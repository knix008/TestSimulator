// My Editor — the application shell.
//
//   menu bar (frameless title bar) · icon toolbar · [folder tree | tabs +
//   find bar + editor] · status bar, plus the dialogs.
//
// Documents: `docs` holds the metadata of every tab (path, encoding, line
// ending, language, dirty…); the text lives in CodeMirror EditorStates —
// the active one inside the single EditorView, the others in `statesRef`.
// Switching tabs swaps the state in and out of the view, so every tab keeps
// its own undo history, selection and folds.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Annotation, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { indentSelection } from '@codemirror/commands';
import { t, setLanguage, getLanguage, useLanguage } from './lib/i18n';
import { applyTheme, nextThemeId, themeById, setCustomThemes } from './themes';
import { SETTINGS_DEFAULTS, SESSION_VERSION, pickSettings, toggleBottomPanel, hideBottomPanel, activeBottomTab, visibleBottomTabs, mdColWeights, equalMdContent } from './lib/settings';
import {
  call, isElectron, nativeDialog, setDialogFallback, writeClipboardText, readClipboardText, onOpenFiles, onOsFileDrop, rendererReady, pathForFile,
  onCloseRequest, replyClose, onWindowFocus, setWindowTitle, windowControl, quitApp, isMac, openPopup, openHelp, openPrintWindow, warmPopups, sendSettingsPatch, onSettingsPatch, printHtml,
} from './lib/backend';
import { createState, settingsEffects, languageEffect, readOnlyEffect, commands, searchApi, applySaveTransforms, cursorInfo } from './lib/editor';
import { detectLanguage, detectLanguageFromText, languageByName, loadLanguage, FEATURED_LANGUAGES, PLAIN } from './lib/languages';
import { commands as md } from './lib/markdown';
import { resolveFormatter, toolLabel } from './lib/formatters';
import { HexView } from './components/HexView';
import { Outline } from './components/Outline';
import { MarkdownWysiwyg } from './components/MarkdownWysiwyg';
import { dockerfileCompletion, kubernetesCompletion } from './lib/devops';
import { fileToDataUrl, isImageFile, isImageName, resolveImageSrc, analyzeImage, encodeImage, icoDisplaySrc } from './lib/images';
import { buildCodePrintHtmlAsync, highlightCodeLinesAsync, printOptsOf, pageSizeMm } from './lib/print';
import { withProgress, yieldToUi } from './lib/progress';
import { renderMarkdown } from './lib/markdown';
import { applyDiagnostics, clearDiagnostics, countDiagnostics, nextDiagnostic } from './lib/lint';
import { wordAt as spellWordAt, suggest as spellSuggest, addUserWord, ignoreWord, setUserWords, setSpellOptions, refreshAll as spellRefreshAll, isReady as spellReady } from './lib/spell';
import { MenuBar } from './components/MenuBar';
import { Toolbar } from './components/Toolbar';
import { TabBar } from './components/TabBar';
import { EditorPane } from './components/EditorPane';
import { FindBar } from './components/FindBar';
import { MarkdownBar } from './components/MarkdownBar';
import { Preview } from './components/Preview';
import { HtmlPreview, buildHtmlDocument } from './components/HtmlPreview';
import { ImagePreview, ImageBar, isBinaryImageName, isSvgName, insertSvgTag } from './components/ImagePreview';
import { MediaPlayer } from './components/MediaPlayer';
import { restoreAsPicture, isMediaName } from './lib/imagekind';
import { withMenuIcons } from './lib/menuicons';
import { Sidebar } from './components/Sidebar';
import { SearchPanel } from './components/SearchPanel';
import { StatusBar } from './components/StatusBar';
import { TerminalPanel } from './components/TerminalPanel';
import { StartPage } from './components/StartPage';
import { PanelRail, CollapseButton } from './components/PanelRail';
import { PropertiesPanel } from './components/PropertiesPanel';
import buildInfo from './build-info.json';
import { Tutorial } from './components/Tutorial';
import { Icon, LangIcon } from './components/Icons';
import { ContextMenu } from './components/ContextMenu';
import { ConfirmDialog, ErrorDialog, AboutDialog, GotoLineDialog, PromptDialog, LanguagePicker, EncodingPicker, ShortcutsDialog } from './dialogs/Dialogs';
import { SettingsDialog } from './dialogs/SettingsDialog';
import { FileDialog } from './dialogs/FileDialog';
import { ImageDialog } from './dialogs/ImageDialog';
import { ImageExportDialog } from './dialogs/ImageExportDialog';
import { InstallDialog } from './dialogs/InstallDialog';
import { PrintPreviewDialog } from './dialogs/PrintPreviewDialog';
import { ProgressHost } from './dialogs/ProgressDialog';

const BASE_FONT = 12;   // the font size that is 100 % zoom (the default)
// split = multi: n panes as a balanced grid — columns = ceil(√n), rows = ceil(n / columns).
const multiGrid = (n) => { const cols = Math.max(1, Math.ceil(Math.sqrt(n))); return { cols, rows: Math.max(1, Math.ceil(n / cols)) }; };
const EOLS = ['crlf', 'lf', 'cr'];
let nextDocId = 1;

const baseName = (p) => (p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
const dirName = (p) => { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : p; };
// Paths are compared through a normalized key: on Windows (of the host that
// owns the files — the server's platform in the web version) separators and
// case do not matter, so "c:/a/B.txt" and "C:\a\b.txt" are the same file.
let hostIsWindows = navigator.platform.startsWith('Win');
const pathKey = (p) => (!p ? '' : hostIsWindows ? p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() : p.replace(/\/+$/, ''));
const samePath = (a, b) => !!a && !!b && pathKey(a) === pathKey(b);

export default function App() {
  useLanguage();
  const [booted, setBooted] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [tutorialOn, setTutorialOn] = useState(false);
  const [info, setInfo] = useState(null);
  const [settings, setSettingsState] = useState(SETTINGS_DEFAULTS);
  const settingsRef = useRef(settings);
  const [docs, setDocsState] = useState([]);
  const docsRef = useRef([]);
  const [activeId, setActiveIdState] = useState(null);
  const activeIdRef = useRef(null);
  const viewRef = useRef(null);
  const mdLiveSyncs = useRef(new Set());   // source-editor updates copied into Markdown WYSIWYG panes
  const wysiwygViews = useRef(new Set());  // those panes, so a command follows the one that has focus
  const [view, setView] = useState(null);
  const statesRef = useRef(new Map());     // id → EditorState of docs not shown in a pane
  const hexRef = useRef(new Map());        // id → read(offset, length) of a binary document (kind 'hex'; its editor state stays empty)
  // Split view: one or more panes (보기 › 편집 창 나누기). A new pane shows a
  // document no other pane shows — never a second copy of one already on screen —
  // and stays empty when the tabs run out, waiting for the next document opened.
  // The active pane is the one the tab bar, find bar and preview follow, and
  // viewRef is its view.
  const [panes, setPanes] = useState([{ key: 1, docId: null }]);
  const [paneMenu, setPaneMenu] = useState(null);   // { i, el, files: [{ name, path }] | null }
  // The pane's document picker: the open documents, then the files of the
  // folder open in the sidebar (or the active document's folder), then "Open…".
  const openPaneMenu = (i, el, point) => {
    const at = point ? { x: point.x, y: point.y } : null;
    setPaneMenu({ i, el: el || null, x: at ? at.x : 0, y: at ? at.y : 0, files: null });
    const dir = folderRef.current || (() => { const d = getDoc(activeIdRef.current); return d && d.path ? dirName(d.path) : ''; })();
    if (!dir) return;
    call('fs.list', { path: dir, showHidden: false }).then((r) => {
      const entries = (r && r.entries) || (Array.isArray(r) ? r : []);
      const files = entries.filter((e) => !e.isDir).map((e) => ({ name: e.name, path: e.path })).slice(0, 200);
      setPaneMenu((m) => (m && m.i === i && m.el === (el || null) && (!at || (m.x === at.x && m.y === at.y)) ? { ...m, dir, files } : m));
    }).catch(() => {});
  };
  // Picked from the pane menu: an open document moves into the pane, a file is opened there.
  const paneMenuPick = (i, id) => {
    if (id.startsWith('doc:')) { showInPane(i, Number(id.slice(4))); return; }
    if (id === 'open') { focusPane(i, { focus: false }); action('open'); return; }
    if (id.startsWith('file:')) {
      const p = id.slice(5);
      const open = docsRef.current.find((d) => samePath(d.path, p));
      if (open) { showInPane(i, open.id); return; }
      focusPane(i, { focus: false });
      openPath(p);
    }
  };
  const panesRef = useRef(panes);
  const paneKeyRef = useRef(2);
  const paneViews = useRef(new Map());     // pane key → EditorView
  const [paneViewEpoch, setPaneViewEpoch] = useState(0);   // so a pane's preview appears once its editor exists
  const activePaneRef = useRef(0);
  const [activePane, setActivePaneState] = useState(0);
  const updatePanes = (fn) => { const next = fn(panesRef.current.map((p) => ({ ...p }))); panesRef.current = next; setPanes(next); return next; };
  const paneOfDoc = (id) => panesRef.current.findIndex((p) => p.docId === id);
  const viewsOfDoc = (id) => panesRef.current.filter((p) => p.docId === id).map((p) => paneViews.current.get(p.key)).filter(Boolean);
  const viewOfDoc = (id) => {
    const here = panesRef.current[activePaneRef.current];
    if (here && here.docId === id) { const v = paneViews.current.get(here.key); if (v) return v; }
    const i = paneOfDoc(id);
    return i >= 0 ? paneViews.current.get(panesRef.current[i].key) || null : null;
  };
  const paneIdForView = (view) => { for (const p of panesRef.current) { if (paneViews.current.get(p.key) === view) return p.docId; } return null; };
  const savedRef = useRef(new Map());      // id → Text as loaded / last saved
  const checkedRef = useRef(new Map());    // id → last external-change check (ms)
  const untitledRef = useRef(1);
  const [cursor, setCursor] = useState({ line: 1, col: 1, selected: 0, selLines: 0, ranges: 1, chars: 0, lines: 1 });
  const [docVersion, setDocVersion] = useState(0);
  const [message, setMessageState] = useState('');
  const [appLog, setAppLog] = useState([]);
  const messageTimer = useRef(null);
  const [find, setFind] = useState(null);           // { mode, initial }
  const [dialog, setDialog] = useState(null);       // { type, ...props }
  const [folder, setFolder] = useState('');
  const showHidden = !!settings.treeShowHidden;   // the folder tree's hidden files (settings › general › folder tree)
  const [sbRefresh, setSbRefresh] = useState(0);
  const [recent, setRecent] = useState([]);
  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [searchRequest, setSearchRequest] = useState(null);   // { key, initial, scope } → the search panel focuses / runs
  const persistTimer = useRef(null);
  // Mirrors of state read from long-lived closures (event handlers, timers).
  const infoRef = useRef(null); infoRef.current = info;
  const folderRef = useRef(''); folderRef.current = folder;
  const findRef = useRef(null); findRef.current = find;
  const sidebarWidthRef = useRef(240); sidebarWidthRef.current = sidebarWidth;
  const actionRef = useRef(null);
  // Terminal panel: sessions live in the host (core/terminal.js); here only their tabs.
  const [terms, setTerms] = useState([]);
  const termsRef = useRef([]); termsRef.current = terms;
  const [activeTerm, setActiveTerm] = useState(null);
  const [shells, setShells] = useState([]);
  const termNo = useRef(1);

  // ── small helpers ──
  const setSettings = (patch) => { const next = { ...settingsRef.current, ...patch }; settingsRef.current = next; setSettingsState(next); return next; };
  const setDocs = (fn) => { const next = typeof fn === 'function' ? fn(docsRef.current) : fn; docsRef.current = next; setDocsState(next); return next; };
  const patchDoc = (id, patch) => setDocs((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const getDoc = (id) => docsRef.current.find((d) => d.id === id);
  const activeDoc = docs.find((d) => d.id === activeId) || null;
  const setMessage = (msg) => {
    setMessageState(msg);
    if (messageTimer.current) clearTimeout(messageTimer.current);
    if (msg) {
      setAppLog((xs) => [...xs, { t: Date.now(), kind: 'info', msg: String(msg) }].slice(-400));
      messageTimer.current = setTimeout(() => setMessageState(''), 5000);
    }
  };
  const encodingLabel = (id) => { const e = infoRef.current && infoRef.current.encodings.find((x) => x.id === id); return e ? e.label : id; };

  // A dialog that resolves with the user's answer.
  const ask = (props) => new Promise((resolve) => setDialog({ ...props, resolve }));
  const closeDialog = (result) => setDialog((d) => { if (d && d.resolve) d.resolve(result); return null; });
  const showError = (title, message, error) => ask({ type: 'error', title, message, error });
  const confirm = (title, message, buttons, opts = {}) => ask({ type: 'confirm', title, message, buttons, ...opts });

  // ── editor state access (a live pane = its view, others = the map) ──
  const getState = (id) => { const v = viewOfDoc(id); return v ? v.state : statesRef.current.get(id); };
  const putState = (id, state) => {
    const views = viewsOfDoc(id);
    if (views.length) for (const v of views) v.setState(state);
    else statesRef.current.set(id, state);
  };
  // Applies a transaction spec to a document in every pane that shows it.
  const dispatchTo = (id, spec) => {
    const views = viewsOfDoc(id);
    if (views.length) for (const v of views) v.dispatch(spec);
    else { const s = statesRef.current.get(id); if (s) statesRef.current.set(id, s.update(spec).state); }
  };
  const docText = (id) => { const s = getState(id); return s ? s.doc.toString() : ''; };

  const handlersRef = useRef({});
  const handlers = useMemo(() => ({ onChange: (u) => handlersRef.current.onChange && handlersRef.current.onChange(u), onUpdate: (u) => handlersRef.current.onUpdate && handlersRef.current.onUpdate(u) }), []);
  const SYNC = Annotation.define();   // a change mirrored from another pane of the same document
  handlersRef.current.onChange = (u) => {
    const id = paneIdForView(u.view) ?? activeIdRef.current;
    if (id != null && u.docChanged && !u.transactions.some((tr) => tr.annotation(SYNC))) {
      for (const v of viewsOfDoc(id)) {
        if (v === u.view) continue;
        v.dispatch({ changes: u.changes, annotations: SYNC.of(true) });
      }
    }
    const doc = getDoc(id);
    if (!doc) return;
    const saved = savedRef.current.get(id);
    const dirty = !saved || !u.state.doc.eq(saved);
    if (dirty !== doc.dirty) patchDoc(id, { dirty });
    setDocVersion((v) => v + 1);
    schedulePersist();
    if (doc && !doc.path && !doc.language && !doc.langName) {
      const inferred = detectLanguageFromText(u.state.doc.toString());
      if (inferred) applyLanguage({ ...doc, langName: inferred.name });
    }
    scheduleLint(id);
    scheduleFmtCheck(id);
    scheduleAutoSave(id);
  };
  // Auto save (settings › general › session): 'delay' saves an edited file autoSaveDelay seconds after the last
  // edit, 'blur' saves every edited file when the window loses the focus. Only files that exist on disk and
  // are writable — a new untitled document still needs a name from you.
  const autoSaveTimers = useRef(new Map());
  const scheduleAutoSave = (id) => {
    const st = settingsRef.current;
    clearTimeout(autoSaveTimers.current.get(id));
    if (st.autoSave !== 'delay') return;
    autoSaveTimers.current.set(id, setTimeout(() => { const d = getDoc(id); if (d && d.dirty && d.path && !d.readonly && d.kind !== 'hex') saveDoc(id).catch(() => {}); }, Math.max(1, Number(st.autoSaveDelay) || 5) * 1000));
  };
  useEffect(() => {
    const onBlur = () => { if (settingsRef.current.autoSave !== 'blur') return; for (const d of docsRef.current) if (d.dirty && d.path && !d.readonly && d.kind !== 'hex') saveDoc(d.id).catch(() => {}); };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── linting: the language's checker runs in the backend as soon as a file
  // is opened or restored, and again a moment after the last edit. Findings
  // come back as gutter markers / underlines. The editor is never blocked:
  // the run is a separate process and the result is applied only if the
  // document has not changed meanwhile (then it is rerun).
  const lintTimers = useRef(new Map());
  const lintRuns = useRef(new Map());   // id → text that was sent
  const scheduleLint = (id, delay = 700) => {
    if (!settingsRef.current.lint) return;
    const timers = lintTimers.current;
    if (timers.has(id)) clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => { timers.delete(id); runLint(id); }, delay));
    const d = getDoc(id); if (d && d.lint && !d.lint.pending) patchDoc(id, { lint: { ...d.lint, pending: true } });
  };
  const runLint = async (id) => {
    const doc = getDoc(id);
    const state = getState(id);
    if (!doc || !state || !settingsRef.current.lint) return;
    if (doc.kind === 'hex' || doc.kind === 'media') { patchDoc(id, { lint: null }); return; }
    const text = state.doc.toString();
    const guessed = detectLanguage(doc.name) || detectLanguageFromText(text);
    const language = doc.langName || (doc.language && doc.language !== PLAIN ? doc.language : null) || (guessed && guessed.name) || null;
    if (!language) return;
    if (!doc.langName) patchDoc(id, { langName: language });
    lintRuns.current.set(id, text);
    let r;
    try { r = await call('lint.run', { id, path: doc.path || '', name: doc.name, language, text, tool: (settingsRef.current.linters || {})[language] || 'auto' }); } catch (e) { r = { tool: null, diagnostics: [], error: e.message }; }
    if (r && r.cancelled) return;
    if (lintRuns.current.get(id) !== text) return;
    lintRuns.current.delete(id);
    const cur = getDoc(id);
    const st = getState(id);
    if (!cur || !st) return;
    if (st.doc.toString() !== text) { scheduleLint(id, 300); return; }
    dispatchTo(id, applyDiagnostics(st, (r && r.diagnostics) || []));
    const after = getState(id);
    const counts = after ? countDiagnostics(after) : { error: 0, warning: 0, info: 0, total: 0 };
    patchDoc(id, { lint: { tool: r && r.tool, error_msg: (r && r.error) || null, items: (r && r.diagnostics) || [], pending: false, ...counts } });
  };
  const clearLint = (id) => { const st = getState(id); if (st) dispatchTo(id, clearDiagnostics(st)); patchDoc(id, { lint: null }); };
  // ── printing (파일 › 인쇄, Ctrl+P): the desktop app opens a separate
  // print window (preview + destination). The web / smoke test keep the
  // dialog in the page. Markdown and HTML print as rendered (local images
  // embedded as data URLs), a picture / SVG as the picture, anything else
  // as a listing with line numbers.
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const printDoc = async (id = activeIdRef.current) => {
    const doc = getDoc(id);
    const st = getState(id);
    if (!doc || !st) return;
    const text = st.doc.toString();
    const title = doc.name;
    const base = doc.path ? dirName(doc.path) : folderRef.current || '';
    const isCode = doc.langName !== 'Markdown' && doc.langName !== 'HTML' && !isBinaryImageName(doc.name) && !isSvgName(doc.name);
    const printOpts = printOptsOf(settingsRef.current);
    const big = text.length > 40000 || st.doc.lines > 800;
    let lineHtml;
    let html;
    const built = await withProgress({ title: t('prog_print'), message: t('prog_print_build'), detail: title, delay: big ? 0 : 160 }, async ({ report }) => {
      if (isCode) {
        report({ message: t('prog_print_highlight'), value: 0.05 });
        lineHtml = await highlightCodeLinesAsync(st, printOpts.tabSize, (v) => report({ value: v, message: t('prog_print_highlight') }));
      }
      if (doc.langName === 'HTML') {
        report({ message: t('prog_print_build'), value: 0.4 });
        return buildHtmlDocument(text, base);
      }
      let body;
      if (isBinaryImageName(doc.name) && doc.path) {
        report({ message: t('prog_image_load'), value: 0.3 });
        try {
          const r = await call('file.dataUrl', { path: doc.path });
          const src = /\.ico$/i.test(doc.name) ? icoDisplaySrc(r.dataUrl) : r.dataUrl;
          body = `<div class="pic"><img src="${src}" alt="${esc(title)}"></div>`;
        } catch { body = `<p class="muted">${esc(t('img_pv_broken'))}</p>`; }
      } else if (isSvgName(doc.name)) {
        body = `<div class="pic"><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}" alt="${esc(title)}"></div>`;
      } else if (doc.langName === 'Markdown') {
        report({ message: t('prog_print_build'), value: 0.25 });
        const host = document.createElement('div');
        host.innerHTML = renderMarkdown(text);
        const imgs = [...host.querySelectorAll('img[src]')];
        for (let i = 0; i < imgs.length; i++) {
          try { imgs[i].setAttribute('src', await resolveImageSrc(imgs[i].getAttribute('src'), base)); } catch { /* left as is */ }
          report({ value: 0.25 + 0.5 * ((i + 1) / Math.max(1, imgs.length)) });
        }
        body = `<article class="md">${host.innerHTML}</article>`;
      } else {
        report({ message: t('prog_print_pages'), value: 0.7 });
        return buildCodePrintHtmlAsync({ title, path: doc.path || doc.name, lang: doc.langName, text, lineHtml, opts: printOpts }, (v) => report({ value: v, message: t('prog_print_pages') }));
      }
      const paper = pageSizeMm(printOpts);
      const css = `html,body{margin:0}body{font-family:Segoe UI,Malgun Gothic,Apple SD Gothic Neo,Noto Sans KR,Helvetica,Arial,sans-serif;color:#111;font-size:12pt;line-height:1.55}
h1{font-size:1.8em;border-bottom:1px solid #999;padding-bottom:4px}h2{font-size:1.45em;border-bottom:1px solid #bbb;padding-bottom:3px}h3{font-size:1.2em}
pre,code{font-family:Cascadia Mono,Consolas,D2Coding,Menlo,monospace;font-size:10.5pt}pre{background:#f4f4f4;border:1px solid #ddd;border-radius:4px;padding:8px;white-space:pre-wrap;word-break:break-all;break-inside:avoid}
img{max-width:100%;height:auto;page-break-inside:avoid;break-inside:avoid}table{border-collapse:collapse}.md table td,.md table th{border:1px solid #bbb;padding:3px 8px}blockquote{border-left:3px solid #999;margin:0;padding:2px 12px;color:#444}
.pic{display:flex;justify-content:center}.title{font-size:10pt;color:#666;border-bottom:1px solid #ccc;margin-bottom:12px;padding-bottom:4px}
.page{width:${paper.w}mm;min-height:${paper.h}mm;box-sizing:border-box;padding:${printOpts.printMargin}mm;background:#fff}
@page{size:${paper.w}mm ${paper.h}mm;margin:0}
@media screen{body{background:#b7b7b7;padding:14px 0 22px}.page{box-shadow:0 3px 14px rgba(0,0,0,.32);margin:0 auto 22px}}
@media print{body{background:#fff;padding:0}.page{box-shadow:none;margin:0;width:auto}}`;
      return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body class="paged"><div class="page"><div class="title">${esc(doc.path || doc.name)}</div>${body}</div></body></html>`;
    });
    html = built;
    const job = { html, title, code: isCode, text: isCode ? text : undefined, path: doc.path || doc.name, lang: isCode ? doc.langName : undefined, lineHtml };
    if (openPrintWindow(job)) return;
    const ok = await ask({ type: 'printPreview', ...job });
    if (ok) printHtml((ok && ok.html) || html, t('print_title'), { print: t('print_title'), close: t('cancel') }, ok && typeof ok === 'object' ? ok : undefined);
  };
  // An image of the preview saved as a file: the export dialog picks the
  // format / quality / transparency, then the save dialog the place.
  const saveImage = async (src, alt) => {
    const r = await ask({ type: 'imageExport', src, alt });
    if (!r) return;
    try {
      const p = await nativeDialog('save', { name: r.name, defaultPath: folderRef.current ? `${folderRef.current}${(infoRef.current && infoRef.current.sep) || '/'}${r.name}` : undefined });
      if (!p) return;
      await call('file.writeDataUrl', { path: p, dataUrl: r.dataUrl });
      setMessage(t('pv_image_saved', { path: p }));
    } catch (e) { await showError(t('error_title'), e.message, e); }
  };

  // ── code formatting (편집 › 문서 정렬, Shift+Alt+F): the whole document
  // through the formatter chosen for its language (settings › 정렬), the
  // first one installed by default; 'indent' only re-indents with the editor's
  // own rules, which is also the fallback when nothing is installed.
  const reindentDoc = (id) => {
    const v = viewOfDoc(id);
    if (!v) return false;
    const sel = v.state.selection;
    v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } });
    indentSelection(v);
    const len = v.state.doc.length;
    v.dispatch({ selection: { anchor: Math.min(sel.main.anchor, len), head: Math.min(sel.main.head, len) } });
    return true;
  };
  const formatDoc = async (id = activeIdRef.current, { quiet = false } = {}) => {
    const doc = getDoc(id);
    const st = getState(id);
    if (!doc || !st) return false;
    const lang = doc.langName;
    const choice = (settingsRef.current.formatters || {})[lang] || 'auto';
    if (choice === 'none') { if (!quiet) setMessage(t('fmt_off', { lang })); return false; }
    if (!lang || choice === 'indent') { reindentDoc(id); if (!quiet) setMessage(t('fmt_done', { tool: t('fmt_indent') })); { const after = getState(id); if (after) setFmtCheck({ id, doc: after.doc, formatted: true }); } return true; }
    const text = st.doc.toString();
    let r;
    try {
      r = await withProgress({ title: t('prog_format'), message: t('prog_format_run'), detail: doc.name, delay: text.length > 20000 ? 0 : 160 },
        () => call('format.run', { path: doc.path || '', name: doc.name, language: lang, text, tool: choice, tabSize: settingsRef.current.tabSize, insertSpaces: settingsRef.current.insertSpaces }));
    } catch (e) { if (!quiet) setMessage(`${t('fmt_failed', { tool: lang })}: ${e.message}`); return false; }
    if (r.error) {
      if (!r.tool) { reindentDoc(id); if (!quiet) setMessage(t('fmt_none', { lang })); return true; }
      // The chosen tool is not installed: offer to install it (package manager, progress popup), then format.
      if (r.notInstalled && !quiet) {
        if (r.installable) {
          const yes = await confirm(t('inst_ask_title', { tool: r.tool }), t('inst_ask_msg', { tool: r.tool, lang }), [{ id: 'yes', label: t('inst_ask_yes'), kind: 'primary' }, { id: 'cancel', label: t('cancel') }], { icon: 'download', kind: 'info' });
          if (yes !== 'yes') return false;
          let st;
          try { st = await call('install.start', { tool: r.tool }); } catch (e) { st = { error: e.message }; }
          if (st.error) { setMessage(`${t('inst_failed', { tool: r.tool })}: ${st.error}`); return false; }
          if (st.manual) { await showError(t('inst_manual_title', { tool: r.tool }), st.manual); return false; }
          let withRuntime = false;
          if (st.missing && st.runtime) {
            const go = await confirm(t('inst_ask_runtime_title', { pm: st.missing }), t('inst_ask_runtime_msg', { pm: st.missing, tool: r.tool }), [{ id: 'yes', label: t('inst_ask_yes'), kind: 'primary' }, { id: 'cancel', label: t('cancel') }], { icon: 'download', kind: 'info' });
            if (go !== 'yes') return false;
            withRuntime = true;
            try { st = await call('install.start', { tool: r.tool, installRuntime: true }); } catch (e) { st = { error: e.message }; }
            if (st.error) { setMessage(`${t('inst_failed', { tool: r.tool })}: ${st.error}`); return false; }
            if (st.missing) { await showError(t('inst_manual_title', { tool: r.tool }), t('inst_missing_pm', { pm: st.missing, tool: r.tool })); return false; }
          } else if (st.missing) { await showError(t('inst_manual_title', { tool: r.tool }), t('inst_missing_pm', { pm: st.missing, tool: r.tool })); return false; }
          const ok = await ask({ type: 'install', tool: r.tool, jobId: st.id, installRuntime: withRuntime });
          if (!ok) return false;
          try { setFmtTools(await call('format.tools', { dir: fmtDirRef.current, refresh: true })); } catch { /* the label catches up on the next listing */ }   // forget the cached "not installed"
          return formatDoc(id, { quiet });
        }
        await showError(t('inst_manual_title', { tool: r.tool }), r.hint || t('inst_no_recipe', { tool: r.tool }));
        return false;
      }
      if (!quiet) setMessage(`${t('fmt_failed', { tool: r.tool })}: ${r.error}`);
      return false;
    }
    const next = String(r.text).replace(/\r\n?/g, '\n');
    const cur = getState(id);
    if (!cur || cur.doc.toString() !== text) return false;   // edited meanwhile
    if (next !== text) {
      const main = cur.selection.main;
      const line = cur.doc.lineAt(main.head);
      const lineNo = line.number, col = main.head - line.from;
      dispatchTo(id, { changes: { from: 0, to: cur.doc.length, insert: next } });
      const after = getState(id);
      if (after) {
        const l = after.doc.line(Math.min(lineNo, after.doc.lines));
        const pos = Math.min(l.from + col, l.to);
        dispatchTo(id, { selection: { anchor: pos }, scrollIntoView: true });
      }
      scheduleLint(id, 300);
    }
    if (!quiet) setMessage(t(next === text ? 'fmt_unchanged' : 'fmt_done', { tool: r.tool }));
    { const after = getState(id); if (after) setFmtCheck({ id, doc: after.doc, formatted: true }); }
    return true;
  };

  // ── which formatter each language gets (format.tools: the tools per
  // language and whether each is installed) — for the toolbar label next to
  // the format button. Looked up for the open folder (project-local npm tools
  // first), again when settings › 정렬 rescans or installs one.
  const [fmtTools, setFmtTools] = useState(null);
  const fmtDir = folder || (activeDoc && activeDoc.path ? dirName(activeDoc.path) : '');
  const fmtDirRef = useRef(''); fmtDirRef.current = fmtDir;
  useEffect(() => {
    let live = true;
    call('format.tools', { dir: fmtDir }).then((r) => { if (live) setFmtTools(r); }).catch(() => { if (live) setFmtTools({}); });
    return () => { live = false; };
  }, [fmtDir]);

  // ── "already formatted": a moment after the last edit the active document
  // is run through its formatter (the same call as 문서 정렬, result thrown
  // away) and the format button is disabled when nothing would change. A
  // stale answer is harmless: it is keyed by the document's Text, which the
  // editor replaces on every change.
  const [fmtCheck, setFmtCheck] = useState(null);   // { id, doc: Text, formatted }
  const fmtCheckTimer = useRef(null);
  const fmtCheckRun = useRef(0);
  // Would the editor's own re-indent (the 'indent' choice and the fallback) change anything?
  const wouldReindent = (st) => {
    let changed = false;
    const all = st.update({ selection: { anchor: 0, head: st.doc.length } }).state;
    indentSelection({ state: all, dispatch: (tr) => { changed = !tr.newDoc.eq(st.doc); } });
    return changed;
  };
  const checkFormatted = async (id) => {
    const doc = getDoc(id);
    const st = getState(id);
    if (!doc || !st || st.doc.length === 0) return;
    const run = ++fmtCheckRun.current;
    const lang = doc.langName;
    const choice = (settingsRef.current.formatters || {})[lang] || 'auto';
    if (choice === 'none') return;
    if (!lang || choice === 'indent') { setFmtCheck({ id, doc: st.doc, formatted: !wouldReindent(st) }); return; }
    const text = st.doc.toString();
    let r = null;
    try { r = await call('format.run', { path: doc.path || '', name: doc.name, language: lang, text, tool: choice, tabSize: settingsRef.current.tabSize, insertSpaces: settingsRef.current.insertSpaces }); } catch { r = null; }
    if (run !== fmtCheckRun.current) return;
    let formatted = false;
    if (!r) formatted = false;
    else if (r.error) formatted = !r.tool ? !wouldReindent(st) : false;   // no tool at all → the re-indent fallback; a missing tool → the button offers to install it
    else formatted = String(r.text).replace(/\r\n?/g, '\n') === text;
    setFmtCheck({ id, doc: st.doc, formatted });
  };
  const scheduleFmtCheck = (id, delay = 800) => {
    if (fmtCheckTimer.current) clearTimeout(fmtCheckTimer.current);
    fmtCheckTimer.current = setTimeout(() => { fmtCheckTimer.current = null; if (id === activeIdRef.current) checkFormatted(id); }, delay);
  };
  // A new active document, its language or the formatter choice: check again.
  useEffect(() => { if (activeDoc) scheduleFmtCheck(activeDoc.id, 100); }, [activeDoc && activeDoc.id, activeDoc && activeDoc.langName, settings.formatters, fmtTools]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── find in files / in the open documents ──
  const searchOpenDocs = ({ query, regex, caseSensitive, wholeWord }) => {
    let re;
    try {
      let src = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
      re = new RegExp(src, `gu${caseSensitive ? '' : 'i'}`);
    } catch (e) { return { hits: [], error: e.message }; }
    const hits = [];
    let truncated = false;
    for (const d of docsRef.current) {
      const st = getState(d.id);
      if (!st) continue;
      const doc = st.doc;
      for (let ln = 1; ln <= doc.lines && !truncated; ln++) {
        const line = doc.line(ln);
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line.text))) {
          if (m[0] === '') { re.lastIndex++; continue; }
          hits.push({ docId: d.id, name: d.name, path: d.path, line: ln, col: m.index + 1, endCol: m.index + m[0].length + 1, text: line.text.slice(0, 240) });
          if (hits.length >= 2000) { truncated = true; break; }
        }
      }
    }
    return { hits, files: docsRef.current.length, truncated };
  };
  // A hit: open (or activate) the file and select the match.
  const openSearchHit = async (h) => {
    let doc = h.docId != null ? getDoc(h.docId) : docsRef.current.find((d) => samePath(d.path, h.path));
    if (!doc && h.path) doc = await openPath(h.path);
    if (!doc) return;
    activate(doc.id);
    setTimeout(() => {
      const v = viewOfDoc(doc.id) || viewRef.current;
      if (!v) return;
      const st = v.state;
      const ln = Math.min(Math.max(1, h.line), st.doc.lines);
      const line = st.doc.line(ln);
      const from = Math.min(line.from + Math.max(0, (h.col || 1) - 1), line.to);
      const to = Math.min(line.from + Math.max(0, (h.endCol || h.col || 1) - 1), line.to);
      v.dispatch({ selection: { anchor: from, head: Math.max(from, to) }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
      v.focus();
    }, 30);
  };
  const findInFiles = (scope) => {
    const v = viewRef.current;
    const sel = v ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : '';
    changeSettings({ sidebarVisible: true, searchVisible: true });
    setSearchRequest({ key: Date.now(), initial: sel && !sel.includes('\n') ? sel : '', scope: scope || (folderRef.current ? 'folder' : 'open') });
  };
  // The divider between the folder tree and the search section: the search
  // section takes half of the column by default; dragging changes the share.
  const sidebarColumnRef = useRef(null);
  const onSearchResizeStart = (e) => {
    e.preventDefault();
    const col = sidebarColumnRef.current;
    if (!col) return;
    const move = (ev) => { const r = col.getBoundingClientRect(); setSettings({ searchRatio: Math.max(0.15, Math.min(0.85, (r.bottom - ev.clientY) / r.height)) }); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { searchRatio: settingsRef.current.searchRatio }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const lintAll = () => { for (const d of docsRef.current) { if (settingsRef.current.lint) scheduleLint(d.id, 0); else clearLint(d.id); } };
  useEffect(() => {
    if (activeId == null || !settings.lint) return undefined;
    scheduleLint(activeId, 0);
    return undefined;
  }, [activeId, settings.lint]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!booted || !settings.lint) return undefined;
    lintAll();
    return undefined;
  }, [booted]);   // eslint-disable-line react-hooks/exhaustive-deps
  handlersRef.current.onUpdate = (u) => { setCursor(cursorInfo(u.state)); for (const fn of mdLiveSyncs.current) fn(u); };

  const newDocState = (text, { selection } = {}) => {
    let state = createState(text, settingsRef.current, handlers);
    if (selection) {
      const anchor = Math.min(state.doc.length, selection.anchor || 0), head = Math.min(state.doc.length, selection.head ?? anchor);
      state = state.update({ selection: EditorSelection.create([EditorSelection.range(anchor, head)]) }).state;
    }
    return state;
  };
  // Global editor options (indent guides, wrap, …) live in compartments. A
  // tab's stored state can predate the last toggle, so every swap onto a
  // view re-applies the current settings — the toolbar button then wins.
  const applyEditorSettings = (settings = settingsRef.current) => {
    const effects = settingsEffects(settings);
    const live = new Set(panesRef.current.map((p) => p.docId).filter((id) => id != null));
    for (const v of paneViews.current.values()) v.dispatch({ effects });
    for (const [id, s] of statesRef.current) {
      if (!live.has(id)) statesRef.current.set(id, s.update({ effects }).state);
    }
  };
  const loadViewState = (v, state) => {
    if (!v) return;
    v.setState(state);
    v.dispatch({ effects: settingsEffects(settingsRef.current) });
  };

  // ── language (async: grammars load on first use) ──
  const applyLanguage = useCallback((doc) => {
    const desc = doc.language ? (doc.language === PLAIN ? null : languageByName(doc.language)) : detectLanguage(doc.name) || languageByName(doc.langName);
    const langName = desc ? desc.name : null;
    if (langName !== doc.langName) patchDoc(doc.id, { langName });
    scheduleLint(doc.id, 0);
    loadLanguage(desc).then((support) => {
      const cur = getDoc(doc.id);
      if (!cur || (cur.langName || null) !== langName) return;
      // Dockerfiles and Kubernetes manifests (YAML) complete their own vocabulary (lib/devops.js) on top of the grammar.
      // Markdown WYSIWYG is a separate pane (MarkdownWysiwyg), so the source editor stays plain text.
      const extra = support && support.language && (langName === 'Dockerfile' ? [support.language.data.of({ autocomplete: dockerfileCompletion })] : langName === 'YAML' ? [support.language.data.of({ autocomplete: kubernetesCompletion })] : []);
      dispatchTo(doc.id, { effects: languageEffect([support, extra || []]) });
      scheduleLint(doc.id, 0);
    }).catch(() => { scheduleLint(doc.id, 0); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── tabs ──
  // Makes pane `i` the active one (its view becomes viewRef, its document the active document).
  const focusPane = useCallback((i, { focus = true } = {}) => {
    const pane = panesRef.current[i];
    if (!pane) return;
    const v = paneViews.current.get(pane.key) || null;
    const changed = activePaneRef.current !== i || viewRef.current !== v;
    activePaneRef.current = i;
    setActivePaneState(i);
    viewRef.current = v;
    setView(v);
    activeIdRef.current = pane.docId;
    setActiveIdState(pane.docId);
    if (v) setCursor(cursorInfo(v.state));
    if (changed) setDocVersion((x) => x + 1);
    if (focus && v) setTimeout(() => v.focus(), 0);
    schedulePersist();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activate = useCallback((id) => {
    // Already in this pane: stay. Shown only in another pane: that pane becomes the active one.
    const here = panesRef.current[activePaneRef.current];
    if (!(here && here.docId === id)) {
      const pi = paneOfDoc(id);
      if (id != null && pi >= 0 && pi !== activePaneRef.current) { focusPane(pi); if (id != null) checkExternal(id); return; }
    }
    const pane = panesRef.current[activePaneRef.current];
    const v = pane ? paneViews.current.get(pane.key) || null : null;
    const prev = pane ? pane.docId : activeIdRef.current;
    // Already shown here: the live state is in the view — never replace it with the stored copy.
    if (prev === id && v) { activeIdRef.current = id; setActiveIdState(id); setTimeout(() => v.focus(), 0); return; }
    if (v && prev != null && prev !== id && getDoc(prev)) statesRef.current.set(prev, v.state);
    if (pane) updatePanes((ps) => { ps[activePaneRef.current].docId = id; return ps; });
    activeIdRef.current = id;
    setActiveIdState(id);
    if (v && id != null) {
      const s = statesRef.current.get(id);
      if (s) { loadViewState(v, s); setCursor(cursorInfo(v.state)); }
      setTimeout(() => v.focus(), 0);
    }
    setDocVersion((x) => x + 1);
    if (id != null) checkExternal(id);
    schedulePersist();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Shows document `id` in pane `i` (moving it there if another pane had it).
  const showInPane = (i, id) => {
    const from = paneOfDoc(id);
    if (from === i) { focusPane(i); return; }
    if (from >= 0) { const fv = paneViews.current.get(panesRef.current[from].key); if (fv) statesRef.current.set(id, fv.state); updatePanes((ps) => { ps[from].docId = null; return ps; }); if (fv) fv.setState(newDocState('')); }
    focusPane(i, { focus: false });
    activate(id);
  };

  // The layout: 'none' (one pane) · 'cols' · 'rows' · 'grid' (2 × 2). A new pane
  // shows a document that no other pane shows (the next tab in order); with no
  // tab left over it stays empty until a document is opened. Removed panes hand
  // theirs back.
  // mode: none · cols · rows · grid (the View menu) · multi (the toolbar button: n panes in a balanced grid, 2‥9)
  const setSplit = (mode, n) => {
    const count = mode === 'grid' ? 4 : mode === 'multi' ? Math.max(2, Math.min(9, n || 2)) : mode === 'cols' || mode === 'rows' ? 2 : 1;
    const cur = panesRef.current;
    if (count > cur.length) {
      const next = cur.map((p) => ({ ...p }));
      // Every new pane takes a document no pane shows yet, in tab order — the same file is
      // never opened twice. With the tabs used up the pane stays empty and waits: the next
      // document opened goes there (fillEmptyPane in addDoc).
      const shown = new Set(next.map((p) => p.docId).filter((id) => id != null));
      const spare = docsRef.current.filter((d) => !shown.has(d.id)).map((d) => d.id);
      while (next.length < count) { const id = spare.length ? spare.shift() : null; if (id != null) shown.add(id); next.push({ key: paneKeyRef.current++, docId: id }); }
      panesRef.current = next;
      setPanes(next);
    } else if (count < cur.length) {
      // Keep the panes that show something (the active one first), drop the rest.
      const active = cur[activePaneRef.current];
      const ordered = [...cur.filter((p) => p.docId != null && p === active), ...cur.filter((p) => p.docId != null && p !== active), ...cur.filter((p) => p.docId == null)];
      const keep = new Set(ordered.slice(0, count));
      const next = cur.filter((p) => keep.has(p)).map((p) => ({ ...p }));
      for (const p of cur) { if (keep.has(p)) continue; const v = paneViews.current.get(p.key); if (v && p.docId != null && getDoc(p.docId)) statesRef.current.set(p.docId, v.state); }
      panesRef.current = next;
      setPanes(next);
      const ai = next.findIndex((p) => p.key === active.key);
      focusPane(ai >= 0 ? ai : 0, { focus: false });
    }
    if (mode === 'multi') { const g = multiGrid(count); changeSettings({ split: mode, paneCount: count, colFracs: Array(g.cols).fill(1 / g.cols), rowFracs: Array(g.rows).fill(1 / g.rows) }); }
    else changeSettings({ split: mode });
  };
  // The × of a pane showing a document: if another pane still shows it, only
  // this pane goes; otherwise the document is closed (asking about unsaved
  // changes first) and the pane goes with it.
  const closePaneAndDoc = async (i) => {
    const pane = panesRef.current[i];
    if (!pane) return;
    const shared = pane.docId != null && panesRef.current.some((p, j) => j !== i && p.docId === pane.docId);
    if (pane.docId != null && !shared) { if (!(await closeDocs([pane.docId]))) return; }
    const j = panesRef.current.findIndex((p) => p.key === pane.key);
    if (j >= 0 && panesRef.current.length > 1) closePane(j);
    collapseEmpty();   // a pane that showed the closed document (or was empty already) goes too
  };
  // Closes one pane of a split (an empty one, from its "닫기"): the others stay as they are; the
  // layout follows the count — one pane left → no split, two → columns, three → the grid with the last spanning.
  const closePane = (i) => {
    const cur = panesRef.current;
    if (cur.length < 2 || !cur[i]) return;
    const gone = cur[i];
    const v = paneViews.current.get(gone.key);
    if (v && gone.docId != null && getDoc(gone.docId)) statesRef.current.set(gone.docId, v.state);
    const next = cur.filter((_, j) => j !== i).map((p) => ({ ...p }));
    panesRef.current = next;
    setPanes(next);
    const st = settingsRef.current;
    const mode = next.length === 1 ? 'none' : st.split === 'multi' ? 'multi' : next.length === 2 ? (st.split === 'rows' ? 'rows' : 'cols') : 'grid';
    const ai = Math.min(activePaneRef.current <= i ? activePaneRef.current : activePaneRef.current - 1, next.length - 1);
    focusPane(Math.max(0, ai), { focus: false });
    if (mode === 'multi') { const g = multiGrid(next.length); changeSettings({ split: mode, paneCount: next.length, colFracs: Array(g.cols).fill(1 / g.cols), rowFracs: Array(g.rows).fill(1 / g.rows) }); }
    else changeSettings({ split: mode });
  };
  const nextPane = () => { const n = panesRef.current.length; if (n > 1) focusPane((activePaneRef.current + 1) % n); };

  // A document just opened goes to the pane a split left empty (that is what it is waiting
  // for), so nothing has to be moved by hand. Returns the pane it went to, or -1.
  const fillEmptyPane = (id) => {
    if (panesRef.current.length < 2 || id == null || paneOfDoc(id) >= 0) return -1;
    const i = panesRef.current.findIndex((p) => p.docId == null);
    if (i < 0) return -1;
    updatePanes((ps) => { ps[i].docId = id; return ps; });
    const v = paneViews.current.get(panesRef.current[i].key);
    const st = statesRef.current.get(id);
    if (v && st) loadViewState(v, st);
    return i;
  };

  // New documents nobody has typed in: no file, no text, not edited, and not shown in another pane than the active one.
  const pristineUntitled = () => docsRef.current.filter((d) => {
    if (d.path || d.untitledNo == null || d.dirty || d.kind) return false;
    const st = getState(d.id);
    if (!st || st.doc.length) return false;
    return !panesRef.current.some((p, i) => i !== activePaneRef.current && p.docId === d.id);
  }).map((d) => d.id);

  const addDoc = (meta, text, { activateIt = true, dirty = false, selection } = {}) => {
    const id = nextDocId++;
    const doc = { id, path: null, name: '', encoding: settingsRef.current.defaultEncoding, eol: settingsRef.current.defaultEol, language: null, langName: null, dirty, readonly: false, mtime: null, size: 0, missing: false, untitledNo: null, ...meta };
    const state = newDocState(text, { selection });
    statesRef.current.set(id, state);
    savedRef.current.set(id, dirty ? null : state.doc);
    if (dirty && meta.savedText !== undefined) savedRef.current.set(id, newDocState(meta.savedText).doc);
    // Opening a file replaces an untouched new document (untitled, empty, unchanged) that no other pane shows.
    const drop = meta.path && activateIt ? pristineUntitled() : [];
    setDocs((ds) => [...ds.filter((d) => !drop.includes(d.id)), doc]);
    applyLanguage(doc);
    if (doc.readonly) dispatchTo(id, { effects: readOnlyEffect(true) });
    fillEmptyPane(id);
    if (activateIt) activate(id);
    for (const gone of drop) { statesRef.current.delete(gone); savedRef.current.delete(gone); checkedRef.current.delete(gone); hexRef.current.delete(gone); }
    return doc;
  };

  const newUntitled = (text = '', opts = {}) => {
    const n = untitledRef.current++;
    const dl = settingsRef.current.defaultLanguage;   // settings › general › files: the language a new document starts with
    return addDoc({ untitledNo: n, name: t('untitled', { n }), ...(dl && dl !== 'auto' ? { language: dl } : {}), ...opts.meta }, text, opts);
  };

  const removeDocs = (ids) => {
    const set = new Set(ids);
    const remaining = docsRef.current.filter((d) => !set.has(d.id));
    const idx = docsRef.current.findIndex((d) => d.id === activeIdRef.current);
    for (const id of ids) { statesRef.current.delete(id); savedRef.current.delete(id); checkedRef.current.delete(id); hexRef.current.delete(id); }
    setDocs(remaining);
    // Other panes showing a removed document get one nobody shows, or go empty.
    const shown = new Set(panesRef.current.map((p) => p.docId));
    const free = remaining.map((d) => d.id).filter((id) => !shown.has(id));
    updatePanes((ps) => {
      ps.forEach((p, i) => {
        if (!set.has(p.docId) || i === activePaneRef.current) return;
        const id = free.shift();
        p.docId = id == null ? null : id;
        const v = paneViews.current.get(p.key);
        if (v) { const st = id != null ? statesRef.current.get(id) : null; loadViewState(v, st || newDocState('')); }
      });
      return ps;
    });
    if (set.has(activeIdRef.current)) {
      const elsewhere = new Set(panesRef.current.map((p, i) => (i === activePaneRef.current ? null : p.docId)));
      const candidates = remaining.filter((d) => !elsewhere.has(d.id));
      const next = candidates[Math.min(idx, candidates.length - 1)] || candidates[candidates.length - 1];
      activeIdRef.current = null;
      updatePanes((ps) => { ps[activePaneRef.current].docId = null; return ps; });
      if (next) activate(next.id);
      else if (!remaining.length) { setActiveIdState(null); newUntitled(); }
      else { const v = viewRef.current; if (v) v.setState(newDocState('')); setActiveIdState(null); setDocVersion((x) => x + 1); }
      if (panesRef.current.length > 1 && panesRef.current.some((p) => p.docId == null)) setTimeout(() => collapseEmpty(), 0);
    } else { schedulePersist(); if (panesRef.current.length > 1 && panesRef.current.some((p) => p.docId == null)) setTimeout(() => collapseEmpty(), 0); }
  };
  // Panes left with nothing to show go away (the last one stays): the remaining panes are laid out afresh —
  // one → no split, otherwise the layout for their number (closePane).
  const collapseEmpty = () => {
    for (let i = panesRef.current.length - 1; i >= 0 && panesRef.current.length > 1; i--) if (panesRef.current[i].docId == null) closePane(i);
  };

  // ── open ──
  // A file is never opened twice: an already open tab is activated instead,
  // and a second request for a file that is still being read joins the first.
  const openingRef = useRef(new Map());   // pathKey → Promise<doc>
  const openPath = (p, opts = {}) => {
    if (!opts.quiet) setStartOpen(false);
    const key = pathKey(p);
    const pending = openingRef.current.get(key);
    if (pending && !opts.encoding) return pending.then((d) => { if (d && opts.activateIt !== false) activate(d.id); return d; });
    const job = openPathNow(p, opts).finally(() => { if (openingRef.current.get(key) === job) openingRef.current.delete(key); });
    openingRef.current.set(key, job);
    return job;
  };
  // `quiet`: report nothing to the user — no error dialog, just null. The
  // session restore opens with it: before boot the dialog host is not mounted
  // (see the `!booted` branch), so an awaited dialog would never be answered
  // and the app would sit on "세션 복원" forever.
  const openPathNow = async (p, { encoding = null, activateIt = true, force = false, quiet = false } = {}) => {
    let existing = docsRef.current.find((d) => samePath(d.path, p));
    if (existing && !encoding) { if (activateIt) activate(existing.id); return existing; }
    const name = baseName(p);
    const MAX_TEXT = 64 * 1024 * 1024;
    let err = null;
    const doc = await withProgress({ title: t('prog_open'), message: t('prog_open_file'), detail: name, delay: 180 }, async ({ report }) => {
      try {
        if (!force && !encoding && isMediaName(name)) return await openMedia(p, { activateIt, quiet });
        if (!force && !encoding && isBinaryImageName(name)) {
          report({ message: t('prog_hex') });
          return await openHex(p, { activateIt, quiet });
        }
        if (!force && !encoding) {
          report({ message: t('prog_sniff') });
          let s = null;
          try { s = await call('file.sniff', { path: p }); } catch { s = null; }
          if (s && s.binary) { report({ message: t('prog_hex') }); return await openHex(p, { activateIt, quiet }); }
          if (s && s.size > MAX_TEXT) { err = { code: 'ETOOBIG', name }; return null; }
        }
        report({ message: t('prog_read') });
        const r = await call('file.read', { path: p, encoding: encoding || (force ? 'utf8' : null), defaultEol: settingsRef.current.defaultEol });
        if (!existing) existing = docsRef.current.find((d) => samePath(d.path, r.path));
        if (existing && !encoding) { if (activateIt) activate(existing.id); return existing; }
        report({ message: t('prog_prepare'), value: 0.85 });
        await yieldToUi();
        if (existing) {
          const state = newDocState(r.text, { selection: { anchor: 0 } });
          putState(existing.id, state);
          savedRef.current.set(existing.id, state.doc);
          patchDoc(existing.id, { encoding: r.encoding, eol: r.eol, dirty: false, mtime: r.mtime, size: r.size, readonly: r.readonly, missing: false });
          if (activateIt) activate(existing.id);
          setCursor(cursorInfo(state));
          return existing;
        }
        const opened = addDoc({ path: r.path, name: r.name, encoding: r.encoding, eol: r.eol, mtime: r.mtime, size: r.size, readonly: r.readonly }, r.text, { activateIt });
        call('recent.touch', { path: r.path }).then(setRecent).catch(() => {});
        setMessage(t('opened', { name: r.name }));
        return opened;
      } catch (e) {
        err = e;
        if (e.code === 'ETOOBIG') {
          let s = null;
          try { s = await call('file.sniff', { path: p }); } catch { s = null; }
          if (s && s.binary && !force) return openHex(p, { activateIt, quiet });
        } else if (e.code === 'EBINARY' && !force) return openHex(p, { activateIt, quiet });
        return null;
      }
    });
    if (doc) return doc;
    if (err) {
      if (err.code === 'ENOENT') call('recent.remove', { path: p }).then(setRecent).catch(() => {});
      if (quiet) setMessage(t('open_failed', { name }));
      else if (err.code === 'ETOOBIG') await showError(t('too_big_title'), t('too_big_msg', { name }), err);
      else await showError(t('error_title'), t('open_failed', { name }), err);
    }
    return null;
  };

  // A file that is not text: a binary picture (PNG · JPEG · GIF · WebP · AVIF · BMP · ICO · HEIC · HEIF · DCM) fills the
  // pane as the image itself (Hexa opens a hex dump beside it); anything
  // else is a hex dump (components/HexView.jsx) in a read-only document whose
  // editor state stays empty. The hex view fetches the bytes it shows through
  // file.readRange (hexRef holds the reader), so the file's size does not
  // matter. A binary file stays in this view — it is not reopened as text.
  const decodeBase64 = (b64) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
  const hexReader = (path) => async (offset, length) => decodeBase64((await call('file.readRange', { path, offset, length })).base64);
  const ensureHexReader = (doc) => {
    if (!doc || !doc.path) return null;
    let read = hexRef.current.get(doc.id);
    if (!read) { read = hexReader(doc.path); hexRef.current.set(doc.id, read); }
    return read;
  };
  const openHex = async (p, { activateIt = true, quiet = false } = {}) => {
    try {
      const r = await call('file.readRange', { path: p, offset: 0, length: 0 });   // the resolved path, size and mtime
      const existing = docsRef.current.find((d) => samePath(d.path, r.path));
      if (existing) {
        ensureHexReader(existing);
        if (activateIt) activate(existing.id);
        return existing;
      }
      const id = nextDocId;   // addDoc takes the next id: the reader must be there before the first render
      const image = isBinaryImageName(r.name);   // PNG · JPEG · GIF · WebP · AVIF · BMP · ICO · HEIC · HEIF · DCM: the picture fills the pane; Hexa shows the bytes beside it
      hexRef.current.set(id, hexReader(r.path));
      const doc = addDoc({ path: r.path, name: r.name, kind: 'hex', language: PLAIN, mtime: r.mtime, size: r.size, readonly: true, imageHex: false }, '', { activateIt });
      call('recent.touch', { path: r.path }).then(setRecent).catch(() => {});
      setMessage(t(image ? 'img_opened' : 'hex_opened', { name: r.name }));
      return doc;
    } catch (e) {
      if (quiet) setMessage(t('open_failed', { name: baseName(p) }));
      else await showError(t('error_title'), t('open_failed', { name: baseName(p) }), e);
      return null;
    }
  };
  const openMedia = async (p, { activateIt = true, quiet = false } = {}) => {
    try {
      const r = await call('file.readRange', { path: p, offset: 0, length: 0 });
      const existing = docsRef.current.find((d) => samePath(d.path, r.path));
      if (existing) { if (activateIt) activate(existing.id); return existing; }
      const doc = addDoc({ path: r.path, name: r.name, kind: 'media', language: PLAIN, mtime: r.mtime, size: r.size, readonly: true }, '', { activateIt });
      call('recent.touch', { path: r.path }).then(setRecent).catch(() => {});
      setMessage(t('media_opened', { name: r.name }));
      return doc;
    } catch (e) {
      if (quiet) setMessage(t('open_failed', { name: baseName(p) }));
      else await showError(t('error_title'), t('open_failed', { name: baseName(p) }), e);
      return null;
    }
  };
  const openFiles = async (paths) => {
    const run = async (report) => {
      let last = null;
      for (let i = 0; i < paths.length; i++) {
        if (report) report({ message: t('prog_open_file'), detail: baseName(paths[i]), value: paths.length ? i / paths.length : 0 });
        const d = await openPath(paths[i], { activateIt: false });
        if (d) last = d;
      }
      if (last) activate(last.id);
    };
    if (paths.length > 1) await withProgress({ title: t('prog_open'), message: t('prog_open_file'), delay: 0 }, ({ report }) => run(report));
    else await run();
  };

  const openDialog = async () => {
    const start = activeDocRef.current && activeDocRef.current.path ? dirName(activeDocRef.current.path) : folderRef.current || undefined;
    const paths = await nativeDialog('open', { multi: true, defaultPath: start });
    if (paths && paths.length) await openFiles(paths);
  };

  const openFolderDialog = async () => {
    const p = await nativeDialog('openFolder', { defaultPath: folderRef.current || undefined });
    if (p) { setFolder(p); setSettings({ sidebarVisible: true }); call('session.save', { folder: p, sidebarVisible: true }).catch(() => {}); }
  };

  // ── save ──
  const saveDoc = async (id, { as = false, encoding = null } = {}) => {
    const doc = getDoc(id);
    if (!doc) return false;
    if (doc.kind === 'hex' || doc.kind === 'media') { setMessage(t(doc.kind === 'media' ? 'media_readonly' : 'hex_readonly')); return false; }
    let target = doc.path;
    if (as || !target) {
      const f = folderRef.current, sep = (infoRef.current && infoRef.current.sep) || '/';
      const p = await nativeDialog('save', { defaultPath: doc.path || (f ? `${f}${sep}${doc.name}` : undefined), name: doc.name });
      if (!p) return false;
      target = p;
    }
    const enc = encoding || doc.encoding;
    if (settingsRef.current.formatOnSave) await formatDoc(id, { quiet: true });
    // Save-time transforms are applied to the document itself, so what you see is what was written.
    const state = getState(id);
    const before = state.doc.toString();
    const after = applySaveTransforms(before, settingsRef.current);
    if (after !== before) dispatchTo(id, { changes: { from: 0, to: state.doc.length, insert: after } });
    const text = after;
    let force = false;
    try {
      if (!/^utf/.test(enc) && !(await call('file.canEncode', { text, encoding: enc }))) {
        const r = await confirm(t('enc_lossy_title'), t('enc_lossy_msg', { enc: encodingLabel(enc) }), [{ id: 'yes', label: t('yes'), kind: 'danger' }, { id: 'cancel', label: t('cancel') }]);
        if (r !== 'yes') return false;
        force = true;
      }
      // The line ending written: the document's own, or the one the settings force on every save (settings › files).
      const policy = settingsRef.current.eolOnSave;
      const eol = policy === 'lf' || policy === 'crlf' ? policy : doc.eol;
      const r = await withProgress({ title: t('prog_save'), message: t('prog_save_file'), detail: baseName(target), delay: text.length > 200000 ? 0 : 200 },
        () => call('file.write', { path: target, text, encoding: enc, eol, force }));
      const nowState = getState(id);
      savedRef.current.set(id, nowState.doc);
      const renamed = !samePath(doc.path, r.path);
      patchDoc(id, { path: r.path, name: r.name, encoding: enc, eol, dirty: false, mtime: r.mtime, size: r.size, readonly: false, missing: false });
      if (renamed && !doc.language) applyLanguage({ ...doc, path: r.path, name: r.name });
      call('recent.touch', { path: r.path }).then(setRecent).catch(() => {});
      setMessage(t('saved', { name: r.name }));
      if (renamed && folderRef.current && r.path.startsWith(folderRef.current)) setSbRefresh((x) => x + 1);
      schedulePersist();
      return true;
    } catch (e) {
      await showError(t('error_title'), t('save_failed', { name: baseName(target) }), e);
      return false;
    }
  };

  const saveAll = async () => {
    const dirty = docsRef.current.filter((d) => d.dirty);
    if (!dirty.length) { setMessage(t('nothing_to_save')); return true; }
    const ok = await withProgress({ title: t('prog_save'), message: t('prog_save_all'), delay: dirty.length > 1 ? 0 : 200 }, async ({ report }) => {
      for (let i = 0; i < dirty.length; i++) {
        report({ message: t('prog_save_file'), detail: dirty[i].name, value: i / dirty.length });
        if (!(await saveDoc(dirty[i].id))) return false;
      }
      return true;
    });
    if (ok) setMessage(t('all_saved'));
    return !!ok;
  };

  // ── close ──
  // Resolves true when the document may go (saved or discarded).
  const confirmDiscard = async (doc) => {
    if (!doc.dirty || !settingsRef.current.confirmClose) return true;
    activate(doc.id);
    const r = await confirm(t('unsaved_title'), t('unsaved_msg', { name: doc.name }), [
      { id: 'save', label: t('save'), kind: 'primary' }, { id: 'discard', label: t('dont_save'), kind: 'danger' }, { id: 'cancel', label: t('cancel') },
    ], { icon: 'warning', kind: 'danger' });
    if (r === 'save') return saveDoc(doc.id);
    return r === 'discard';
  };

  const closeDocs = async (ids) => {
    const ok = [];
    for (const id of ids) {
      const d = getDoc(id);
      if (!d) continue;
      if (await confirmDiscard(d)) ok.push(id); else break;
    }
    if (ok.length) removeDocs(ok);
    return ok.length === ids.length;
  };

  const closeAllForExit = async () => {
    const dirty = docsRef.current.filter((d) => d.dirty);
    if (!dirty.length || !settingsRef.current.confirmClose) return true;
    if (dirty.length === 1) return confirmDiscard(dirty[0]);
    const r = await confirm(t('unsaved_title'), t('unsaved_many', { n: dirty.length }), [
      { id: 'save', label: t('save_all_and_close'), kind: 'primary' }, { id: 'discard', label: t('discard_all'), kind: 'danger' }, { id: 'cancel', label: t('cancel') },
    ], { icon: 'warning', kind: 'danger' });
    if (r === 'save') return saveAll();
    return r === 'discard';
  };

  // ── reload / external changes ──
  const reloadDoc = async (id, { encoding = null, keepSelection = true } = {}) => {
    const doc = getDoc(id);
    if (!doc || !doc.path) return;
    if (doc.kind === 'hex') {
      try { const r = await call('file.readRange', { path: doc.path, offset: 0, length: 0 }); patchDoc(id, { mtime: r.mtime, size: r.size, readonly: true, dirty: false, missing: false }); checkedRef.current.set(id, Date.now()); }   // the view refetches: its cache is keyed by mtime / size
      catch (e) { await showError(t('error_title'), t('open_failed', { name: doc.name }), e); }
      return;
    }
    try {
      const r = await withProgress({ title: t('prog_open'), message: t('prog_read'), detail: doc.name, delay: 160 },
        () => call('file.read', { path: doc.path, encoding: encoding || doc.encoding, defaultEol: settingsRef.current.defaultEol }));
      const old = getState(id);
      const sel = keepSelection && old ? { anchor: old.selection.main.anchor, head: old.selection.main.head } : { anchor: 0 };
      const state = newDocState(r.text, { selection: sel });
      putState(id, state);
      savedRef.current.set(id, state.doc);
      patchDoc(id, { encoding: r.encoding, eol: r.eol, dirty: false, mtime: r.mtime, size: r.size, readonly: r.readonly, missing: false });
      if (id === activeIdRef.current) setCursor(cursorInfo(state));
      checkedRef.current.set(id, Date.now());
    } catch (e) {
      await showError(t('error_title'), t('open_failed', { name: doc.name }), e);
    }
  };

  const checkExternal = async (id) => {
    const doc = getDoc(id);
    if (!doc || !doc.path || doc.mtime == null) return;
    const last = checkedRef.current.get(id) || 0;
    if (Date.now() - last < 1500) return;
    checkedRef.current.set(id, Date.now());
    try {
      const st = await call('file.stat', { path: doc.path });
      const cur = getDoc(id);
      if (!cur) return;
      if (cur.kind !== 'hex' && cur.readonly !== st.readonly) { patchDoc(id, { readonly: st.readonly }); dispatchTo(id, { effects: readOnlyEffect(st.readonly) }); }
      if (Math.abs(st.mtime - cur.mtime) < 1 && st.size === cur.size) return;
      if (!cur.dirty && settingsRef.current.reloadChangedFiles) { await reloadDoc(id); return; }
      patchDoc(id, { mtime: st.mtime, size: st.size });   // ask once per change
      const r = await confirm(t('changed_title'), t('changed_msg', { name: cur.name }), [{ id: 'yes', label: t('yes'), kind: 'primary' }, { id: 'no', label: t('no') }], { icon: 'warning', kind: 'info' });
      if (r === 'yes') await reloadDoc(id);
      else patchDoc(id, { dirty: true });
    } catch (e) {
      if (e.code === 'ENOENT') {
        const cur = getDoc(id);
        if (cur && !cur.missing) {
          patchDoc(id, { missing: true, dirty: true });
          await confirm(t('deleted_title'), t('deleted_msg', { name: cur.name }), [{ id: 'ok', label: t('ok'), kind: 'primary' }], { icon: 'warning', kind: 'info' });
        }
      }
    }
  };

  // ── session ──
  const schedulePersist = () => {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(persistNow, 1000);
  };
  const persistNow = () => {
    persistTimer.current = null;
    if (!bootedRef.current) return;
    const tabs = docsRef.current.map((d) => {
      const s = getState(d.id);
      const sel = s ? s.selection.main : null;
      const tab = { path: d.path, name: d.name, untitledNo: d.untitledNo, encoding: d.encoding, eol: d.eol, language: d.language, cursor: sel ? { anchor: sel.anchor, head: sel.head } : null };
      if (d.kind === 'hex') { tab.kind = 'hex'; tab.imageHex = !!d.imageHex; }
      if (d.kind === 'media') tab.kind = 'media';
      if (d.dirty && s && s.doc.length <= 512 * 1024) tab.draft = s.doc.toString();
      return tab;
    });
    const activeTab = docsRef.current.findIndex((d) => d.id === activeIdRef.current);
    const paneDocs = panesRef.current.map((p) => docsRef.current.findIndex((d) => d.id === p.docId));
    call('session.save', { tabs, activeTab: Math.max(0, activeTab), folder: folderRef.current, sidebarWidth: sidebarWidthRef.current, paneDocs, activePane: activePaneRef.current }).catch(() => {});
  };
  const bootedRef = useRef(false);
  const activeDocRef = useRef(null);
  activeDocRef.current = activeDoc;

  // ── boot ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let session = {};
      let appInfo = null;
      // Startup: the desktop shell hands over the saved session it read itself (window.__MED_SESSION__, only when it is
      // already in the current format), so the first frame has the right theme, language and start page without waiting
      // for the Node service, which is still starting. Older files still go through session.get (the service migrates them).
      // (Only on the first load: the shell's script runs again on a reload, with the session as it was at startup.)
      const firstLoad = typeof performance === 'undefined' || !performance.getEntriesByType || (performance.getEntriesByType('navigation')[0] || {}).type !== 'reload';
      const handed = typeof window !== 'undefined' && firstLoad ? window.__MED_SESSION__ : null;
      const infoP = call('app.info').catch((e) => { console.error(e); return null; });
      try { session = handed && Number(handed.sessionVersion) >= SESSION_VERSION ? handed : await call('session.get'); } catch (e) { console.error(e); }
      if (cancelled) return;
      const hostPlatform = typeof window !== 'undefined' && window.__MED_HOST__ && window.__MED_HOST__.platform;
      if (hostPlatform) hostIsWindows = hostPlatform === 'win32';
      infoP.then((info) => { if (cancelled || !info) return; setInfo(info); if (info.platform) hostIsWindows = info.platform === 'win32'; });
      call('term.shells').then(setShells).catch(() => {});
      const s = pickSettings(session);
      settingsRef.current = s; setSettingsState(s);
      // The running service may still be on the previous default (fully opaque).
      // Remember 80% and the new session version so a later choice of 0% stays.
      if ((Number(session.sessionVersion) || 1) < 7 && session.startScreen && session.startScreen.transparency === 0 && s.startScreen.transparency === 80) {
        call('session.save', { startScreen: s.startScreen, sessionVersion: 7 }).catch(() => {});
      }
      setLanguage(s.language);
      setCustomThemes(s.customThemes);
      applyTheme(s.theme);
      setRecent(Array.isArray(session.recent) ? session.recent : []);
      setUserWords(Array.isArray(session.userWords) ? session.userWords : []);
      setSpellOptions({ codeAll: !!s.spellCodeAll });
      setSidebarWidth(session.sidebarWidth || 240);
      if (session.folder) { try { await call('file.stat', { path: session.folder }); setFolder(session.folder); } catch { /* folder gone: start without one */ } }
      // The window comes up now; the previous documents open behind it.
      // Saving the session waits for the restore (bootedRef), so a half-restored
      // tab list never replaces the saved one.
      const tabs = s.restoreSession && Array.isArray(session.tabs) ? session.tabs.filter(Boolean) : [];
      const activeTab = Math.min(Math.max(0, session.activeTab || 0), Math.max(0, tabs.length - 1));
      if (!tabs.length || s.showStartOnLaunch) setStartOpen(true);
      setBooted(true);
      rendererReady();
      // Restore the tabs (files are re-read; unsaved drafts come back dirty).
      // A file that no longer exists is not restored: its tab is dropped, or —
      // when it had unsaved changes — those come back in a new untitled document
      // so nothing is lost. With nothing to restore the editor starts with a new
      // empty document. Every text file is read at once; the tabs still come
      // back in their old order, and the one that was active is shown as soon
      // as it is in.
      const reads = tabs.map((tab) => (tab.path && !isMediaName(tab.name || baseName(tab.path)) && tab.kind !== 'media' && !restoreAsPicture(tab)
        ? call('file.read', { path: tab.path, encoding: tab.encoding || null, defaultEol: s.defaultEol }).then((r) => ({ r }), (e) => ({ e }))
        : null));
      let restored = 0;
      let shown = false;
      const seen = new Set();
      if (tabs.length > 1) setMessage(t('prog_restore_file'));
      {
        for (let i = 0; i < tabs.length; i++) {
          if (cancelled) return;
          const tab = tabs[i];
          if (tab.path) { const k = pathKey(tab.path); if (seen.has(k)) continue; seen.add(k); }
          const before = docsRef.current.length;
          try {
            if (tab.path) {
              // Same path as File › Open (`openPath`): a raster goes to openHex
              // (picture fill). Do not file.read with the tab's encoding — that
              // skips the binary sniff and pastes the bytes into the editor.
              if (isMediaName(tab.name || baseName(tab.path)) || tab.kind === 'media') {
                const media = await openPath(tab.path, { activateIt: false, quiet: true });
                if (media) { restored++; continue; }
              }
              if (restoreAsPicture(tab)) {
                const hex = await openPath(tab.path, { activateIt: false, quiet: true });
                if (hex) {
                  if (tab.imageHex) patchDoc(hex.id, { imageHex: true });
                  restored++;
                  continue;
                }
              }
              const read = await (reads[i] || call('file.read', { path: tab.path, encoding: tab.encoding || null, defaultEol: s.defaultEol }).then((x) => ({ r: x }), (e) => ({ e })));
              const r = read.r || null;
              const readErr = read.e || null;
              if (!r && readErr && (readErr.code === 'EBINARY' || readErr.code === 'ETOOBIG') && !tab.draft) {
                const hex = await openPath(tab.path, { activateIt: false, quiet: true });
                if (hex) { restored++; continue; }
              }
              if (r) {
                const hasDraft = typeof tab.draft === 'string';
                addDoc({ path: r.path, name: r.name, encoding: r.encoding, eol: tab.eol || r.eol, language: tab.language || null, mtime: r.mtime, size: r.size, readonly: r.readonly, savedText: hasDraft ? r.text : undefined }, hasDraft ? tab.draft : r.text, { activateIt: false, dirty: hasDraft && tab.draft !== r.text, selection: tab.cursor });
                restored++;
              } else if (typeof tab.draft === 'string' && tab.draft.trim()) {
                newUntitled(tab.draft, { activateIt: false, dirty: true, selection: tab.cursor, meta: { encoding: tab.encoding || s.defaultEncoding, eol: tab.eol || s.defaultEol, language: tab.language || null } });
                restored++;
              }
            } else {
              const n = tab.untitledNo || untitledRef.current;
              untitledRef.current = Math.max(untitledRef.current, n + 1);
              addDoc({ untitledNo: n, name: t('untitled', { n }), encoding: tab.encoding || s.defaultEncoding, eol: tab.eol || s.defaultEol, language: tab.language || null }, tab.draft || '', { activateIt: false, dirty: !!tab.draft, selection: tab.cursor });
              restored++;
            }
          } catch (e) { console.error('restore failed', e); } finally {
            // The first document in, and then the one that was active, is shown right away.
            const added = docsRef.current.length > before ? docsRef.current[docsRef.current.length - 1] : null;
            if (added && !cancelled && (!shown || i === activeTab)) { activate(added.id); shown = true; }
          }
        }
      }
      if (cancelled) return;
      if (tabs.length > 1) setMessage('');
      if (!restored) newUntitled('', { activateIt: false });
      const list = docsRef.current;
      const idx = Math.min(Math.max(0, session.activeTab || 0), list.length - 1);
      if (!restored) activate(list[idx].id);
      // The split layout and what each pane showed.
      const mode = s.split || 'none';
      if (mode !== 'none' && Array.isArray(session.paneDocs)) {
        const count = mode === 'grid' ? 4 : mode === 'multi' ? Math.max(2, Math.min(9, s.paneCount || 2)) : 2;
        const next = [{ key: panesRef.current[0].key, docId: list[idx].id }];
        for (let i = 1; i < count; i++) {
          const d = list[session.paneDocs[i]];
          next.push({ key: paneKeyRef.current++, docId: d ? d.id : null });
        }
        panesRef.current = next;
        setPanes(next);
        const ap = Math.min(Math.max(0, session.activePane || 0), count - 1);
        if (ap !== 0) setTimeout(() => focusPane(ap), 50);
      }
      bootedRef.current = true;
      if (!restored) setStartOpen(true);
      schedulePersist();   // anything changed while the documents were coming in
      if (settingsRef.current.lint) lintAll();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Files from the OS (command line / Explorer / second instance).
  useEffect(() => onOpenFiles((paths) => { openFiles(paths); }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { warmPopups(); }, []);
  // A drop onto the Tauri window arrives with paths (the webview does not expose File.path).
  useEffect(() => onOsFileDrop(async ({ paths, x, y }) => {
    if (!paths || !paths.length) return;
    const cur = getDoc(activeIdRef.current);
    const v = viewRef.current;
    if (cur && cur.langName === 'Markdown' && paths.every((p) => isImageName(p)) && v) {
      const at = Number.isFinite(x) ? v.posAtCoords({ x, y }) : null;
      const parts = [];
      for (const p of paths) {
        try {
          const r = await call('file.dataUrl', { path: p });
          if (!r || !r.dataUrl) continue;
          parts.push(`![${baseName(p).replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '')}](${r.dataUrl})`);
        } catch { /* unreadable */ }
      }
      if (parts.length) {
        const pos = typeof at === 'number' ? at : v.state.selection.main.head;
        const line = v.state.doc.lineAt(pos);
        const insert = (pos > line.from ? '\n' : '') + parts.join('\n') + '\n';
        v.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, scrollIntoView: true });
        v.focus();
        return;
      }
    }
    await openFiles(paths);
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Window close (desktop) / page unload (web) with unsaved documents.
  useEffect(() => onCloseRequest(async () => { persistNow(); replyClose(await closeAllForExit()); }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (isElectron) return undefined;
    const h = (e) => { if (docsRef.current.some((d) => d.dirty)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);
  // External modifications: check the active document when the window regains focus.
  useEffect(() => onWindowFocus(() => { if (activeIdRef.current != null) checkExternal(activeIdRef.current); }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Window title.
  useEffect(() => { setWindowTitle(activeDoc ? `${activeDoc.dirty ? '● ' : ''}${activeDoc.name} — ${t('appName')} v${buildInfo.version}` : `${t('appName')} v${buildInfo.version}`); }, [activeDoc && activeDoc.name, activeDoc && activeDoc.dirty]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The web version draws its own file dialog.
  useEffect(() => {
    setDialogFallback((kind, opts) => new Promise((resolve) => setDialog({ type: 'file', kind, opts, resolve })));
  }, []);

  // ── settings ──
  // Settings changed in a separate window (settings popup): apply, don't save again, don't echo back.
  useEffect(() => onSettingsPatch((patch) => {
    // The settings window looked the formatters up again (다시 찾기 / an install): take the backend's new list for the toolbar label.
    if (patch.settingsTab) return;   // a note for the settings window only (which tab to show)
    changeSettings(patch, { fromRemote: true });
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const changeSettings = (patch, { fromRemote = false } = {}) => {
    if (patch.formatToolsAt) call('format.tools', { dir: fmtDirRef.current }).then(setFmtTools).catch(() => {});
    if (patch.lintToolsAt) call('lint.tools', { dir: fmtDirRef.current, refresh: true }).catch(() => {});
    const rest = { ...patch };
    delete rest.formatToolsAt;
    delete rest.lintToolsAt;
    if (!Object.keys(rest).length) {
      if (patch.lintToolsAt) lintAll();
      if (!fromRemote && patch.lintToolsAt) sendSettingsPatch(patch);
      return;
    }
    if ((rest.mdPreview !== undefined && rest.mdPreview !== settingsRef.current.mdPreview)
      || (rest.mdWysiwyg !== undefined && rest.mdWysiwyg !== settingsRef.current.mdWysiwyg)) {
      rest.mdColWeights = equalMdContent(settingsRef.current.mdColWeights);
    }
    const next = setSettings(rest);
    if (patch.language !== undefined) { setLanguage(next.language); setDocs((ds) => ds.map((d) => (d.path ? d : { ...d, name: t('untitled', { n: d.untitledNo }) }))); }
    if (patch.customThemes !== undefined) setCustomThemes(next.customThemes);
    if (patch.theme !== undefined || patch.customThemes !== undefined) { const th = applyTheme(next.theme); call('session.save', { themeBg: th.tokens['--bg'] }).catch(() => {}); }
    const editorKeys = ['tabSize', 'insertSpaces', 'wordWrap', 'lineNumbers', 'showWhitespace', 'indentGuides', 'highlightActiveLine', 'autoCloseBrackets', 'bracketMatching', 'foldGutter', 'spellCheck', 'autoIndent', 'lint', 'autocomplete'];
    if (editorKeys.some((k) => patch[k] !== undefined)) applyEditorSettings(next);
    if (patch.spellCodeAll !== undefined) { setSpellOptions({ codeAll: !!next.spellCodeAll }); spellRefreshAll([viewRef.current]); }
    if (patch.lint !== undefined || patch.linters !== undefined || patch.lintToolsAt) lintAll();
    if (!fromRemote) { call('session.save', rest).catch(() => {}); sendSettingsPatch(rest.mdColWeights ? { ...patch, mdColWeights: rest.mdColWeights } : patch); }
  };
  const toggleSetting = (k) => changeSettings({ [k]: !settingsRef.current[k] });
  const zoom = Math.round((settings.fontSize / BASE_FONT) * 100);
  const zoomBy = (d) => changeSettings({ fontSize: Math.max(8, Math.min(40, settingsRef.current.fontSize + d)) });

  // ── document property changes ──
  const setDocLanguage = (id, language) => {
    const doc = getDoc(id);
    if (!doc) return;
    const next = { ...doc, language: language === 'auto' ? null : language };
    patchDoc(id, { language: next.language });
    applyLanguage(next);
    schedulePersist();
  };
  const setDocEol = (id, eol) => { patchDoc(id, { eol, dirty: true }); schedulePersist(); };
  const setDocEncoding = (id, encoding) => { patchDoc(id, { encoding, dirty: true }); schedulePersist(); };
  const reopenWith = async (id, encoding) => {
    const doc = getDoc(id);
    if (!doc || !doc.path) return;
    if (doc.dirty) {
      const r = await confirm(t('reopen_title'), t('reopen_msg', { name: doc.name, enc: encodingLabel(encoding) }), [{ id: 'yes', label: t('yes'), kind: 'danger' }, { id: 'cancel', label: t('cancel') }]);
      if (r !== 'yes') return;
    }
    await reloadDoc(id, { encoding });
  };

  // ── sidebar file operations ──
  const sidebarAction = async (id, p, node) => {
    const sep = (infoRef.current && infoRef.current.sep) || '/';
    const invalid = (v) => (/[\\/:*?"<>|]/.test(v) ? t('new_name') : null);
    try {
      if (id === 'reveal') { await call('os.reveal', { path: p }); return true; }
      if (id === 'copyPath') { await writeClipboardText(p); setMessage(t('copied')); return true; }
      if (id === 'newFile' || id === 'newFolder') {
        const name = await ask({ type: 'prompt', title: t(id === 'newFile' ? 'new_file_title' : 'new_folder_title'), label: t('new_name'), okLabel: t('create'), icon: id === 'newFile' ? 'filePlus' : 'folderNew', validate: invalid });
        if (!name) return false;
        const full = `${p.replace(/[\\/]+$/, '')}${sep}${name}`;
        if (id === 'newFolder') await call('fs.mkdir', { path: full });
        else { await call('file.write', { path: full, text: '', encoding: settingsRef.current.defaultEncoding, eol: settingsRef.current.defaultEol }); await openPath(full); }
        return true;
      }
      if (id === 'rename') {
        const name = await ask({ type: 'prompt', title: t('rename_title'), label: t('new_name'), initial: node.name, icon: 'rename', validate: invalid });
        if (!name || name === node.name) return false;
        const to = `${dirName(p)}${sep}${name}`;
        await call('fs.rename', { from: p, to });
        const open = docsRef.current.find((d) => samePath(d.path, p));
        if (open) { patchDoc(open.id, { path: to, name }); if (!open.language) applyLanguage({ ...open, path: to, name }); }
        return true;
      }
      if (id === 'delete') {
        const r = await confirm(t('delete_title'), t('delete_msg', { name: node.name }), [{ id: 'yes', label: t('delete'), kind: 'danger', icon: 'trash' }, { id: 'cancel', label: t('cancel') }]);
        if (r !== 'yes') return false;
        await call('fs.remove', { path: p });
        const open = docsRef.current.find((d) => samePath(d.path, p));
        if (open) patchDoc(open.id, { missing: true, dirty: true });
        return true;
      }
    } catch (e) {
      await showError(t('error_title'), e.message, e);
    }
    return false;
  };

  // ── drops ──
  // Images dropped on a Markdown document are embedded as data URLs (any
  // other file is opened as a document).
  const insertImages = async (files, pos) => {
    const v = viewRef.current;
    if (!v) return false;
    const parts = [];
    for (const f of files) {
      if (f.size > 16 * 1024 * 1024) continue;
      try { parts.push(`![${f.name.replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '')}](${await fileToDataUrl(f)})`); } catch { /* unreadable */ }
    }
    if (!parts.length) return false;
    const at = typeof pos === 'number' ? pos : v.state.selection.main.head;
    const line = v.state.doc.lineAt(at);
    const insert = (at > line.from ? '\n' : '') + parts.join('\n') + '\n';
    v.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true });
    v.focus();
    return true;
  };
  const dropFiles = async (files, pos) => {
    const cur = getDoc(activeIdRef.current);
    if (cur && cur.langName === 'Markdown' && files.length && files.every(isImageFile) && await insertImages(files, pos)) return;
    const paths = files.map(pathForFile).filter(Boolean);
    if (paths.length) { await openFiles(paths); return; }
    // Browser: no path — read the content and open it as a new document.
    for (const f of files) {
      if (f.size > 64 * 1024 * 1024) continue;
      const text = await f.text();
      addDoc({ name: f.name, untitledNo: null }, text.replace(/\r\n?/g, '\n'), { dirty: true });
    }
  };

  // ── actions (menus, toolbar, shortcuts, status bar) ──
  const withView = (fn) => {
    let v = viewRef.current;
    const el = document.activeElement;
    if (el) for (const w of wysiwygViews.current) if (w.dom === el || w.dom.contains(el)) { v = w; break; }
    if (v) { fn(v); v.focus(); }
  };
  const onTutorialPlace = useCallback((place) => setStartOpen(place === 'start'), []);
  const action = async (id, arg) => {
    if (id === 'showStart') { setStartOpen((v) => !v); return; }
    if (id === 'tutorial') { setTutorialOn(true); setStartOpen(true); return; }
    if (/^(new|open|openFolder|find|replace|formatDoc|print|toggleSplit|togglePreview|html:browser|toggleStructure|toggleTerminal|toggleLog|lintPanel|toggleLintPanel|nextTheme)$/.test(id) || id.startsWith('recent:') || id === 'toggle:mdWysiwyg') setStartOpen(false);
    const v = viewRef.current;
    const cur = activeIdRef.current;
    if (id.startsWith('theme:')) return changeSettings({ theme: id.slice(6) });
    if (id.startsWith('toggle:')) return toggleSetting(id.slice(7));
    if (id.startsWith('lang:')) return setDocLanguage(arg || cur, id.slice(5));
    if (id.startsWith('enc:')) return setDocEncoding(cur, id.slice(4));
    if (id.startsWith('reopen:')) return reopenWith(cur, id.slice(7));
    if (id.startsWith('eol:')) return setDocEol(cur, id.slice(4));
    if (id.startsWith('recentRemove:')) { call('recent.remove', { path: id.slice(13) }).then(setRecent).catch(() => {}); return; }   // the × on a recent-files entry (the menu stays open)
    if (id.startsWith('recent:')) return openPath(id.slice(7));
    if (id.startsWith('formatter:')) { const d = getDoc(activeIdRef.current); if (d && d.langName) changeSettings({ formatters: { ...(settingsRef.current.formatters || {}), [d.langName]: id.slice(10) } }); return; }   // the toolbar picker next to 문서 정렬
    if (id.startsWith('indent:')) { const [kind, n] = id.slice(7).split('-'); return changeSettings({ insertSpaces: kind === 'spaces', tabSize: Number(n) }); }
    if (id.startsWith('tab:')) { const d = docsRef.current[Number(id.slice(4))]; if (d) activate(d.id); return; }
    if (id.startsWith('spell:')) {
      const [, kind, word] = id.split(':');
      const hit = v && typeof arg === 'number' ? spellWordAt(v, arg) : null;
      if (kind === 'replace' && hit) withView((vw) => vw.dispatch({ changes: { from: hit.from, to: hit.to, insert: word } }));
      else if (kind === 'add' && hit) { const words = addUserWord(hit.word); call('session.save', { userWords: words }).catch(() => {}); spellRefreshAll([v]); }
      else if (kind === 'ignore' && hit) { ignoreWord(hit.word); spellRefreshAll([v]); }
      return undefined;
    }
    if (id === 'newTerminal') return newTerminal(arg);
    if (id === 'termSettings') { if (!openPopup('settings', 'terminal')) setDialog({ type: 'settings', tab: 'terminal' }); else sendSettingsPatch({ settingsTab: 'terminal' }); return undefined; }   // ⚙ in the terminal header: settings on the terminal tab (prompt, line endings)
    if (id === 'lintSettings') { if (!openPopup('settings', 'lint')) setDialog({ type: 'settings', tab: 'lint' }); else sendSettingsPatch({ settingsTab: 'lint' }); return undefined; }   // ⚙ in the Problems header: settings on the checks tab
    if (id === 'togglePreview') { const d = getDoc(activeIdRef.current); if (d && isSvgName(d.name)) toggleSetting('imagePreview'); else if (d && isBinaryImageName(d.name)) return undefined; else if (d && d.langName === 'HTML') toggleSetting('htmlPreview'); else if (d && d.langName === 'Markdown') toggleSetting('mdPreview'); return undefined; }   // Ctrl+Shift+M: the preview pane (SVG / HTML / Markdown). A binary image is the picture itself.
    if (id === 'toggleImageHex') {
      const d = getDoc(typeof arg === 'number' ? arg : activeIdRef.current);
      if (d && d.kind === 'hex' && isBinaryImageName(d.name)) {
        ensureHexReader(d);
        patchDoc(d.id, { imageHex: !d.imageHex });
      }
      return undefined;
    }   // a picture file: Hexa opens the bytes beside the image
    if (id === 'toggle:termVisible') id = 'toggleTerminal';
    if (id === 'toggleTerminal' || id === 'toggleLog' || id === 'toggleLintPanel' || id === 'lintPanel') {
      const tab = id === 'toggleLog' ? 'log' : (id === 'toggleLintPanel' || id === 'lintPanel' ? 'lint' : 'terminal');
      const st = settingsRef.current;
      const patch = toggleBottomPanel(st, tab);
      if (st.termHeight === 75) patch.termHeight = SETTINGS_DEFAULTS.termHeight;
      if (tab === 'lint' && patch.showLint && !st.lint) patch.lint = true;
      changeSettings(patch);
      // A shell is only started for the terminal tab. Opening the log or problems
      // must stay on that tab of the same panel.
      if (tab === 'terminal' && patch.showTerminal) {
        if (!terms.length) newTerminal();
        call('term.shells', { refresh: true }).then(setShells).catch(() => {});
      }
      if (patch.showLint && (st.lint || patch.lint) && activeIdRef.current != null) runLint(activeIdRef.current);
      return undefined;
    }
    if (id.startsWith('svg:')) return withView((vw) => insertSvgTag(vw, id.slice(4)));   // the SVG bar: an element at the cursor
    if (id.startsWith('md:heading:')) return withView((vw) => md.heading(vw, Number(id.slice(11))));
    if (id === 'md:image') { setDialog({ type: 'mdImage' }); return undefined; }
    if (id.startsWith('split:')) { setSplit(id.slice(6)); return undefined; }
    // Title bar: collapse / expand the left, right and bottom panels (a hidden panel is shown, expanded).
    if (id === 'panel:left') { const s = settingsRef.current; changeSettings(s.sidebarVisible ? { sidebarCollapsed: !s.sidebarCollapsed } : { sidebarVisible: true, sidebarCollapsed: false }); return undefined; }
    if (id === 'panel:right') { const s = settingsRef.current; changeSettings(s.propsVisible ? { propsCollapsed: !s.propsCollapsed } : { propsVisible: true, propsCollapsed: false }); return undefined; }   // the properties panel
    if (id === 'panel:bottom') {
      const s = settingsRef.current;
      if (visibleBottomTabs(s).length) changeSettings({ bottomCollapsed: !s.bottomCollapsed });
      else { changeSettings({ bottomCollapsed: false }); action(`toggle${activeBottomTab(s) === 'log' ? 'Log' : activeBottomTab(s) === 'lint' ? 'LintPanel' : 'Terminal'}`); }
      return undefined;
    }
    if (id === 'toggleStructure') { const d = getDoc(activeIdRef.current); if (d && (isBinaryImageName(d.name) || isMediaName(d.name) || d.kind === 'media')) return undefined; toggleSetting(d && d.langName === 'Markdown' ? 'mdOutline' : 'minimap'); return undefined; }   // toolbar: the minimap, or a Markdown document's structure panel — not for a picture or a recording. SVG is a text document.
    // The toolbar's split button (and Ctrl+\) steps through the layouts: one → left / right → top / bottom → four → one.
    if (id === 'toggleSplit') { const st = settingsRef.current; setSplit('multi', st.split === 'multi' ? Math.min(9, (st.paneCount || 2) + 1) : 2); return undefined; }   // one more pane per press
    if (id === 'nextPane') { nextPane(); return undefined; }
    if (id === 'lintNext') return withView((vw) => nextDiagnostic(vw));
    if (id === 'lintNow') { if (v && activeIdRef.current != null) runLint(activeIdRef.current); return undefined; }
    if (id.startsWith('md:')) { const fn = md[id.slice(3)]; if (fn) withView((vw) => fn(vw)); return; }
    switch (id) {
      case 'new': newUntitled(); break;
      case 'open': await openDialog(); break;
      case 'openFolder': await openFolderDialog(); break;
      case 'closeFolder': setFolder(''); call('session.save', { folder: '' }).catch(() => {}); break;
      case 'save': await saveDoc(arg || cur); break;
      case 'saveAs': await saveDoc(arg || cur, { as: true }); break;
      case 'saveAll': await saveAll(); break;
      case 'reload': {
        const d = getDoc(arg || cur);
        if (!d || !d.path) break;
        if (d.dirty) { const r = await confirm(t('reload_title'), t('reload_msg', { name: d.name }), [{ id: 'yes', label: t('yes'), kind: 'danger' }, { id: 'cancel', label: t('cancel') }]); if (r !== 'yes') break; }
        await reloadDoc(d.id);
        break;
      }
      case 'close': await closeDocs([arg || cur]); break;
      case 'closeAll': await closeDocs(docsRef.current.map((d) => d.id)); break;
      case 'closeOthers': await closeDocs(docsRef.current.filter((d) => d.id !== (arg || cur)).map((d) => d.id)); break;
      case 'closeRight': { const i = docsRef.current.findIndex((d) => d.id === (arg || cur)); await closeDocs(docsRef.current.slice(i + 1).map((d) => d.id)); break; }
      case 'recentClear': call('recent.clear').then(setRecent).catch(() => {}); break;
      case 'reveal': { const p = arg || (getDoc(cur) || {}).path; if (p) { try { await call('os.reveal', { path: p }); } catch (e) { setMessage(e.message); } } break; }
      case 'openWith': { const p = (getDoc(arg || cur) || {}).path; if (p) { try { await call('os.open', { path: p }); } catch (e) { setMessage(e.message); } } break; }
      case 'html:browser': {
        const d = getDoc(arg || cur);
        if (!d || d.langName !== 'HTML') break;
        // The browser reads the file on disk, so unsaved edits (and a new document) are saved first.
        if (!d.path || d.dirty) { if (!(await saveDoc(d.id))) break; }
        const saved = getDoc(d.id);
        if (!saved || !saved.path) break;
        try {
          await call('browser.open', { path: saved.path });
          setMessage(t('html_browser_opened', { name: saved.name }));
        } catch (e) {
          await showError(t('error_title'), t('html_browser_failed'), e);
        }
        break;
      }
      case 'copyPath': { const p = typeof arg === 'string' ? arg : (getDoc(arg || cur) || {}).path; if (p) { await writeClipboardText(p); setMessage(t('copied')); } break; }
      case 'copyName': { const d = getDoc(arg || cur); if (d) { await writeClipboardText(d.name); setMessage(t('copied')); } break; }
      case 'exit': persistNow(); if (isElectron) { if (await closeAllForExit()) replyClose(true); } else quitApp(); break;
      // edit
      case 'undo': withView(commands.undo); break;
      case 'redo': withView(commands.redo); break;
      case 'cut': withView((vw) => { const sel = vw.state.sliceDoc(vw.state.selection.main.from, vw.state.selection.main.to); if (sel) { writeClipboardText(sel); commands.deleteSelection(vw); } }); break;
      case 'copy': withView((vw) => { const sel = vw.state.selection.ranges.filter((r) => !r.empty).map((r) => vw.state.sliceDoc(r.from, r.to)).join('\n'); if (sel) writeClipboardText(sel); }); break;
      case 'paste': { const text = await readClipboardText(); if (text) withView((vw) => commands.insertText(vw, text)); break; }
      case 'delete': withView(commands.deleteSelection); break;
      case 'selectAll': withView(commands.selectAll); break;
      case 'dupLine': withView(commands.duplicateLine); break;
      case 'delLine': withView(commands.deleteLine); break;
      case 'moveUp': withView(commands.moveLineUp); break;
      case 'moveDown': withView(commands.moveLineDown); break;
      case 'toggleComment': withView(commands.toggleComment); break;
      case 'indent': withView(commands.indent); break;
      case 'outdent': withView(commands.outdent); break;
      case 'upper': withView(commands.upper); break;
      case 'lower': withView(commands.lower); break;
      case 'sortAsc': withView(commands.sortAsc); break;
      case 'sortDesc': withView(commands.sortDesc); break;
      case 'trimWs': withView(commands.trimTrailing); break;
      case 'removeEmpty': withView(commands.removeEmpty); break;
      case 'removeDup': withView(commands.removeDuplicates); break;
      case 'insertDate': withView((vw) => commands.insertText(vw, new Date().toLocaleString())); break;
      case 'formatDoc': await formatDoc(typeof arg === 'number' ? arg : activeIdRef.current); break;
      case 'print': await printDoc(typeof arg === 'number' ? arg : activeIdRef.current); break;
      case 'insertPath': { const d = getDoc(cur); if (d && d.path) withView((vw) => commands.insertText(vw, d.path)); break; }
      case 'foldAll': withView(commands.foldAll); break;
      case 'unfoldAll': withView(commands.unfoldAll); break;
      // search
      case 'find': case 'replace': {
        if (getDoc(activeIdRef.current) && (getDoc(activeIdRef.current).kind === 'hex' || getDoc(activeIdRef.current).kind === 'media')) break;   // a hex dump, a picture, or a recording: nothing to search
        const sel = v ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : '';
        setFind({ mode: id, initial: sel && !sel.includes('\n') ? sel : (findRef.current ? findRef.current.initial : ''), key: Date.now() });
        break;
      }
      case 'findInFiles': findInFiles('folder'); break;
      case 'findInOpen': findInFiles('open'); break;
      case 'findNext': if (findRef.current) withView((vw) => searchApi.next(vw)); else setFind({ mode: 'find', initial: '', key: Date.now() }); break;
      case 'findPrev': if (findRef.current) withView((vw) => searchApi.prev(vw)); else setFind({ mode: 'find', initial: '', key: Date.now() }); break;
      case 'closeFind': setFind(null); withView(() => {}); break;
      case 'selectMatches': withView((vw) => searchApi.selectAll(vw)); break;
      case 'gotoLine': setDialog({ type: 'goto' }); break;
      // view
      case 'zoomIn': zoomBy(1); break;
      case 'zoomOut': zoomBy(-1); break;
      case 'zoomReset': changeSettings({ fontSize: BASE_FONT }); break;
      case 'fullscreen': windowControl('fullscreen'); break;
      case 'nextTheme': changeSettings({ theme: nextThemeId(settingsRef.current.theme) }); break;
      case 'toggleLanguage': changeSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }); break;
      case 'settings': case 'about': case 'shortcuts': if (!openPopup(id)) setDialog({ type: id }); break;
      case 'guide': setDialog({ type: 'shortcuts' }); break;
      case 'openHelp': openHelp(arg || ''); break;
      case 'languagePicker': setDialog({ type: 'language', docId: arg || cur }); break;
      case 'reopenPicker': setDialog({ type: 'encoding', mode: 'reopen' }); break;
      case 'nextTab': case 'prevTab': {
        const list = docsRef.current; const i = list.findIndex((d) => d.id === cur);
        if (list.length > 1) activate(list[(i + (id === 'nextTab' ? 1 : list.length - 1)) % list.length].id);
        break;
      }
      default: break;
    }
    return undefined;
  };
  actionRef.current = action;

  // ── terminals ──
  const newTerminal = async (shell) => {
    const doc = getDoc(activeIdRef.current);
    const cwd = settingsRef.current.termCwd || folderRef.current || (doc && doc.path ? dirName(doc.path) : undefined);
    try {
      const r = await call('term.create', { cwd, shell: shell || settingsRef.current.termShell || undefined });
      const tm = { id: r.id, title: `${r.label} ${termNo.current++}`, shell: r.shell, cwd: r.cwd, buffer: [], seq: 0 };
      setTerms((ts) => [...ts, tm]);
      setActiveTerm(r.id);
      if (!settingsRef.current.showTerminal) {
        const patch = { showTerminal: true, termVisible: true, bottomTab: 'terminal' };
        if (settingsRef.current.termHeight === 75) patch.termHeight = SETTINGS_DEFAULTS.termHeight;
        changeSettings(patch);
      } else if (settingsRef.current.bottomTab !== 'terminal') {
        changeSettings({ bottomTab: 'terminal' });
      }
    } catch (e) { await showError(t('error_title'), e.message, e); }
  };
  const closeTerminal = (id) => {
    call('term.kill', { id }).catch(() => {});
    setTerms((ts) => { const next = ts.filter((x) => x.id !== id); if (activeTerm === id) setActiveTerm(next.length ? next[next.length - 1].id : null); return next; });
  };
  // A dead shell (error, exit, Cygwin ls …) must not remove the tab or hide the panel.
  const reviveTerminal = async (id) => {
    const tm = termsRef.current.find((x) => x.id === id);
    if (!tm) return;
    try {
      const r = await call('term.create', { cwd: tm.cwd, shell: tm.shell });
      setTerms((ts) => ts.map((x) => (x.id === id ? { ...x, id: r.id, cwd: r.cwd, seq: 0 } : x)));
      setActiveTerm((cur) => (cur === id ? r.id : cur));
    } catch { /* the tab stays; the next command retries */ }
  };
  const termSplitRef = useRef(null);
  const onTermResizeStart = (e) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = settingsRef.current.termHeight;
    const move = (ev) => setSettings({ termHeight: Math.max(75, Math.min(window.innerHeight - 200, h0 + (y0 - ev.clientY))) });
    document.body.classList.add('dragging', 'dragging-y');
    const up = () => { document.body.classList.remove('dragging', 'dragging-y'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { termHeight: settingsRef.current.termHeight }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ── keyboard shortcuts (window level, before CodeMirror's own keymap) ──
  useEffect(() => {
    const action = (id) => actionRef.current(id);
    const onKey = (e) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      let handled = true;
      const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
      if (dialog) return;   // dialogs handle their own keys
      const cur = getDoc(activeIdRef.current);
      const inMd = !!cur && cur.langName === 'Markdown' && !inField;
      // Markdown documents: formatting shortcuts (the sidebar keeps Ctrl+Shift+B).
      if (inMd && mod && !e.shiftKey && !e.altKey && /^[1-6]$/.test(e.key)) action(`md:heading:${e.key}`);
      else if (inMd && mod && !e.shiftKey && k === 'b') action('md:bold');
      else if (inMd && mod && !e.shiftKey && k === 'i') action('md:italic');
      else if (inMd && mod && !e.shiftKey && k === 'k') action('md:link');
      else if (inMd && mod && e.key === '`') action('md:inlineCode');
      else if (inMd && mod && e.shiftKey && k === 'x') action('md:strike');
      else if (inMd && mod && e.shiftKey && k === 'q') action('md:quote');
      else if (inMd && mod && e.shiftKey && k === 'c') action('md:codeBlock');
      else if (inMd && mod && e.shiftKey && k === 'i') action('md:image');
      else if (inMd && mod && e.shiftKey && (e.key === '8' || e.key === '*')) action('md:bulletList');
      else if (inMd && mod && e.shiftKey && (e.key === '7' || e.key === '&')) action('md:orderedList');
      else if (inMd && mod && e.shiftKey && (e.key === '9' || e.key === '(')) action('md:taskList');
      else if (mod && e.shiftKey && k === 'm') action('togglePreview');
      else if (inMd && mod && e.shiftKey && k === 'w') action('toggle:mdWysiwyg');
      else if (mod && e.shiftKey && k === 'b') action('toggle:sidebarVisible');
      else if (mod && !e.shiftKey && !e.altKey && k === 'n') action('new');
      else if (mod && !e.shiftKey && k === 'o') action('open');
      else if (mod && e.shiftKey && k === 'o') action('openFolder');
      else if (mod && !e.shiftKey && !e.altKey && k === 's') action('save');
      else if (mod && e.shiftKey && k === 's') action('saveAll');
      else if (mod && e.altKey && k === 's') action('saveAs');
      else if (mod && !e.shiftKey && k === 'w') action('close');
      else if (mod && e.shiftKey && k === 'w') action('closeAll');
      else if (mod && e.key === 'Tab') action(e.shiftKey ? 'prevTab' : 'nextTab');
      else if (mod && (e.key === 'PageDown' || e.key === 'PageUp')) action(e.key === 'PageDown' ? 'nextTab' : 'prevTab');
      else if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) action(`tab:${Number(e.key) - 1}`);
      else if (mod && !e.shiftKey && !e.altKey && k === 'f') action('find');
      else if (mod && e.shiftKey && k === 'f') action('findInFiles');
      else if (mod && e.altKey && k === 'f') action('findInOpen');
      else if (mod && !e.shiftKey && k === 'h') action('replace');
      else if (e.key === 'F3') action(e.shiftKey ? 'findPrev' : 'findNext');
      else if (mod && !e.shiftKey && k === 'g') action('gotoLine');
      else if (mod && !e.shiftKey && k === 'b') action('toggle:sidebarVisible');
      else if (mod && (e.key === '=' || e.key === '+')) action('zoomIn');
      else if (mod && e.key === '-') action('zoomOut');
      else if (mod && e.key === '0') action('zoomReset');
      else if (e.key === 'F11') action('fullscreen');
      else if (e.key === 'F1') action('openHelp');
      else if (e.key === 'F7') action('toggle:spellCheck');
      else if (e.key === 'F8') action('lintNext');
      else if (e.altKey && e.shiftKey && !mod && (e.key === 'F' || e.key === 'f')) action('formatDoc');
      else if (mod && !e.shiftKey && !e.altKey && k === 'p') action('print');
      else if (mod && !e.shiftKey && e.key === '\\') action(settingsRef.current.split === 'none' ? 'split:cols' : 'split:none');
      else if (mod && e.altKey && /^[1-4]$/.test(e.key)) action(`split:${['none', 'cols', 'rows', 'grid'][Number(e.key) - 1]}`);
      else if (e.key === 'F6' && !e.shiftKey && !mod) action('nextPane');
      else if (mod && e.key === '`' && !inMd) action('toggleTerminal');
      else if (mod && e.shiftKey && e.key === '`') action('newTerminal');
      else if (mod && e.key === ',') action('settings');
      else if (mod && !inField && !e.shiftKey && k === 'd') action('dupLine');
      else if (mod && !inField && !e.shiftKey && k === 'l') action('delLine');
      else if (mod && !inField && !e.shiftKey && k === 'u') action('lower');
      else if (mod && !inField && e.shiftKey && k === 'u') action('upper');
      else if (e.key === 'Escape' && find && e.target.closest && e.target.closest('.editor-area')) action('closeFind');
      else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, find]);

  // Ctrl+wheel over the editor zooms.
  useEffect(() => {
    const h = (e) => {
      if (!(isMac ? e.metaKey : e.ctrlKey) || !e.target.closest) return;
      if (e.target.closest('.image-preview')) return;   // the picture zooms itself (Ctrl+wheel)
      if (e.target.closest('.editor-pane') || e.target.closest('.md-wysiwyg')) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); }
    };
    window.addEventListener('wheel', h, { passive: false });
    return () => window.removeEventListener('wheel', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── menus ──
  const sc = (win, mac) => (isMac ? (mac || win.replace('Ctrl', '⌘')) : win);
  const cur = activeDoc;
  const isMarkdown = !!cur && cur.langName === 'Markdown';
  const panelStates = {
    left: { open: !!settings.sidebarVisible && !settings.sidebarCollapsed },
    right: { open: !!settings.propsVisible && !settings.propsCollapsed },
    bottom: { open: visibleBottomTabs(settings).length > 0 && !settings.bottomCollapsed },
  };
  const isHtml = !!cur && cur.langName === 'HTML';
  const isSvg = !!cur && isSvgName(cur.name);                 // SVG source on the left, live picture in the preview pane
  const isBinaryImage = !!cur && isBinaryImageName(cur.name); // PNG · JPEG · GIF · WebP · AVIF · … — the picture (or hex), no minimap
  const isMedia = !!cur && (cur.kind === 'media' || isMediaName(cur.name));
  const docKind = isMedia ? 'media' : isMarkdown ? 'markdown' : isHtml ? 'html' : isSvg ? 'svg' : isBinaryImage ? 'image' : (cur ? 'code' : 'none');
  const canPreview = docKind === 'markdown' || docKind === 'html' || docKind === 'svg';
  const previewOn = docKind === 'markdown' ? !!settings.mdPreview : docKind === 'html' ? !!settings.htmlPreview : docKind === 'svg' ? !!settings.imagePreview : false;
  const bottomOpen = !!(settings.showTerminal || settings.showLog || settings.showLint);
  // 문서 정렬 (toolbar button + menu item): the formatter the active document
  // gets, and whether there is anything for it to do.
  const curState = cur ? getState(cur.id) : null;
  const fmtInfo = cur && cur.kind !== 'hex' && cur.kind !== 'media' ? resolveFormatter({ lang: cur.langName, settings, tools: fmtTools }) : null;
  const fmtEmpty = !curState || curState.doc.length === 0;
  const fmtDone = !!(fmtCheck && cur && curState && fmtCheck.id === cur.id && fmtCheck.doc === curState.doc && fmtCheck.formatted);
  const canFormat = !!cur && !fmtEmpty && !(fmtInfo && fmtInfo.off) && !fmtDone;
  const formatTip = !cur ? null : fmtEmpty ? t('tip_format_empty') : fmtInfo && fmtInfo.off ? t('tip_formatter_off') : fmtDone ? t('tip_format_done', { tool: fmtInfo.label }) : null;
  // The choices for the document's language (as in settings › 정렬): auto, each tool, editor re-indent, off.
  const formatterItems = cur && cur.langName ? () => {
    const lang = cur.langName;
    const choice = (settings.formatters || {})[lang] || 'auto';
    const list = (fmtTools || {})[lang] || [];
    const first = list.find((x) => x.available);
    return [
      { header: t('set_format_for', { lang }) },
      { id: 'formatter:auto', icon: 'format', label: t('fmt_auto', { tool: first ? toolLabel(first) : t('fmt_indent') }), checked: choice === 'auto', radio: true },
      ...list.map((x) => ({ id: `formatter:${x.id}`, icon: 'format', label: toolLabel(x), meta: x.available ? '' : (x.installable ? t('fmt_not_installed_auto') : t('fmt_not_installed_manual')), checked: choice === x.id, radio: true })),
      { id: 'formatter:indent', icon: 'indent', label: t('fmt_indent'), checked: choice === 'indent', radio: true },
      { id: 'formatter:none', icon: 'eyeOff', label: t('fmt_none_opt'), checked: choice === 'none', radio: true },
    ];
  } : null;
  const menus = [
    { id: 'file', label: t('m_file'), labelKey: 'm_file', icon: 'folder', items: () => [
      { id: 'new', label: t('new_file'), icon: 'filePlus', shortcut: sc('Ctrl+N') },
      { id: 'open', label: t('open_file'), icon: 'fileOpen', shortcut: sc('Ctrl+O') },
      { id: 'openFolder', label: t('open_folder'), icon: 'folderOpen', shortcut: sc('Ctrl+Shift+O') },
      ...(folder ? [{ id: 'closeFolder', label: t('close_folder'), icon: 'close' }] : []),
      { sep: true },
      { id: 'save', label: t('save'), icon: 'fileSave', shortcut: sc('Ctrl+S'), disabled: !cur },
      { id: 'saveAs', label: t('save_as'), icon: 'fileSave', shortcut: sc('Ctrl+Alt+S'), disabled: !cur },
      { id: 'saveAll', label: t('save_all'), icon: 'saveAll', shortcut: sc('Ctrl+Shift+S'), disabled: !docs.some((d) => d.dirty) },
      { id: 'reload', label: t('reload'), icon: 'reload', disabled: !cur || !cur.path },
      { sep: true },
      { id: 'print', label: t('print'), icon: 'print', shortcut: sc('Ctrl+P'), disabled: !cur },
      { sep: true },
      { id: 'close', label: t('close'), icon: 'close', shortcut: sc('Ctrl+W'), disabled: !cur },
      { id: 'closeAll', icon: 'closeAll', label: t('close_all'), shortcut: sc('Ctrl+Shift+W'), disabled: !docs.length },
      { id: 'closeOthers', icon: 'closeOthers', label: t('close_others'), disabled: docs.length < 2 },
      { sep: true },
      { id: 'reveal', label: t('reveal'), icon: 'explorer', disabled: !cur || !cur.path || !isElectron },
      { id: 'openWith', label: t('open_with'), icon: 'open', disabled: !cur || !cur.path || !isElectron },
      { id: 'copyPath', label: t('copy_path'), icon: 'copy', disabled: !cur || !cur.path },
      { sep: true },
      { header: t('recent') },
      ...(recent.length ? recent.slice(0, 10).map((p) => ({ id: `recent:${p}`, label: baseName(p), meta: dirName(p), icon: 'clock', remove: `recentRemove:${p}`, removeTip: t('recent_remove') })) : [{ id: 'recentNone', icon: 'clock', label: t('recent_empty'), disabled: true }]),
      ...(recent.length ? [{ id: 'recentClear', label: t('recent_clear'), icon: 'trash' }] : []),
      { sep: true },
      { id: 'exit', icon: 'exit', label: t('exit'), shortcut: isMac ? '⌘Q' : 'Alt+F4' },
    ] },
    { id: 'edit', label: t('m_edit'), labelKey: 'm_edit', icon: 'edit', items: () => [
      { id: 'undo', label: t('undo'), icon: 'undo', shortcut: sc('Ctrl+Z') },
      { id: 'redo', label: t('redo'), icon: 'redo', shortcut: sc('Ctrl+Y') },
      { sep: true },
      { id: 'cut', label: t('cut'), icon: 'cut', shortcut: sc('Ctrl+X') },
      { id: 'copy', label: t('copy'), icon: 'copy', shortcut: sc('Ctrl+C') },
      { id: 'paste', label: t('paste'), icon: 'paste', shortcut: sc('Ctrl+V') },
      { id: 'delete', label: t('delete'), icon: 'delete', shortcut: 'Del' },
      { id: 'selectAll', icon: 'selectAll', label: t('select_all'), shortcut: sc('Ctrl+A') },
      { sep: true },
      { id: 'dupLine', icon: 'dupLine', label: t('dup_line'), shortcut: sc('Ctrl+D') },
      { id: 'delLine', icon: 'delLine', label: t('del_line'), shortcut: sc('Ctrl+L') },
      { id: 'moveUp', label: t('move_up'), icon: 'arrowUp', shortcut: 'Alt+↑' },
      { id: 'moveDown', label: t('move_down'), icon: 'arrowDown', shortcut: 'Alt+↓' },
      { id: 'toggleComment', icon: 'comment', label: t('toggle_comment'), shortcut: sc('Ctrl+/') },
      { id: 'indent', icon: 'indent', label: t('indent'), shortcut: 'Tab' },
      { id: 'outdent', icon: 'outdent', label: t('outdent'), shortcut: 'Shift+Tab' },
      { sep: true },
      { id: 'upper', icon: 'upper', label: t('upper'), shortcut: sc('Ctrl+Shift+U') },
      { id: 'lower', icon: 'lower', label: t('lower'), shortcut: sc('Ctrl+U') },
      { id: 'sortAsc', label: t('sort_asc'), icon: 'sortAsc' },
      { id: 'sortDesc', icon: 'sortDesc', label: t('sort_desc') },
      { id: 'trimWs', icon: 'trimWs', label: t('trim_ws') },
      { id: 'removeEmpty', icon: 'removeEmpty', label: t('remove_empty') },
      { id: 'removeDup', icon: 'removeDup', label: t('remove_dup') },
      { sep: true },
      { id: 'formatDoc', label: t('format_doc'), icon: 'format', shortcut: 'Shift+Alt+F', disabled: !canFormat },
      { sep: true },
      { id: 'insertDate', label: t('insert_date'), icon: 'calendar' },
      { id: 'insertPath', icon: 'link', label: t('insert_path'), disabled: !cur || !cur.path },
    ] },
    { id: 'search', label: t('m_search'), labelKey: 'm_search', icon: 'search', items: () => [
      { id: 'find', label: t('find'), icon: 'search', shortcut: sc('Ctrl+F') },
      { id: 'findNext', icon: 'findNext', label: t('find_next'), shortcut: 'F3' },
      { id: 'findPrev', icon: 'findPrev', label: t('find_prev'), shortcut: 'Shift+F3' },
      { id: 'replace', label: t('replace'), icon: 'replace', shortcut: sc('Ctrl+H') },
      { id: 'selectMatches', icon: 'selectMatches', label: t('select_all_matches'), disabled: !find },
      { sep: true },
      { id: 'findInFiles', icon: 'searchFolder', label: t('find_in_files'), shortcut: sc('Ctrl+Shift+F'), disabled: !folder },
      { id: 'findInOpen', icon: 'searchDocs', label: t('find_in_open'), shortcut: sc('Ctrl+Alt+F') },
      { sep: true },
      { id: 'gotoLine', label: t('goto_line'), icon: 'hash', shortcut: sc('Ctrl+G') },
    ] },
    // Two menus instead of one long 보기: 편집기 = how the editor behaves and draws text, 보기 = the window's layout.
    { id: 'editor', label: t('m_editor'), labelKey: 'm_editor', icon: 'edit', items: () => [
      { id: 'toggle:autoIndent', icon: 'autoIndent', label: t('auto_indent'), checked: settings.autoIndent },
      { id: 'toggle:autocomplete', icon: 'autocomplete', label: t('autocomplete'), checked: settings.autocomplete },
      { id: 'toggle:wordWrap', icon: 'wrap', label: t('word_wrap'), checked: settings.wordWrap },
      { sep: true },
      { id: 'toggle:lineNumbers', icon: 'listOrdered', label: t('line_numbers'), checked: settings.lineNumbers },
      { id: 'toggle:minimap', icon: 'minimap', label: t('minimap'), checked: settings.minimap },
      { id: 'toggle:showWhitespace', icon: 'pilcrow', label: t('show_ws'), checked: settings.showWhitespace },
      { id: 'toggle:highlightActiveLine', icon: 'activeLine', label: t('active_line'), checked: settings.highlightActiveLine },
      { id: 'toggle:foldGutter', icon: 'foldGutter', label: t('fold_gutter'), checked: settings.foldGutter },
      { id: 'foldAll', icon: 'minusBox', label: t('fold_all') },
      { id: 'unfoldAll', icon: 'plusBox', label: t('unfold_all') },
      { sep: true },
      { id: 'toggle:spellCheck', icon: 'spell', label: t('spell_check'), checked: settings.spellCheck, shortcut: 'F7' },
      { id: 'toggle:spellCodeAll', icon: 'code', label: t('spell_code_all'), checked: settings.spellCodeAll, disabled: !settings.spellCheck },
      { id: 'toggle:lint', icon: 'lint', label: t('lint'), checked: settings.lint },
      { id: 'lintNext', icon: 'lintNext', label: t('lint_next'), shortcut: 'F8', disabled: !settings.lint },
      { id: 'lintPanel', icon: 'list', label: t('lint_panel'), disabled: !settings.lint },
    ] },
    { id: 'view', label: t('m_view'), labelKey: 'm_view', icon: 'eye', items: () => [
      { id: 'toggle:sidebarVisible', icon: 'sidebar', label: t('sidebar'), checked: settings.sidebarVisible, shortcut: sc('Ctrl+B') },
      { id: 'toggle:propsVisible', icon: 'properties', label: t('props_title'), checked: !!settings.propsVisible },
      { id: 'toggle:toolbarVisible', icon: 'toolbar', label: t('toolbar'), checked: settings.toolbarVisible },
      { id: 'toggle:statusBarVisible', icon: 'statusbar', label: t('statusbar'), checked: settings.statusBarVisible },
      { id: 'toggle:indentGuides', icon: 'indentGuides', label: t('indent_guides'), checked: settings.indentGuides !== false },
      { sep: true },
      { id: 'split:none', icon: 'splitNone', label: t('split_none'), checked: settings.split === 'none', radio: true, shortcut: sc('Ctrl+Alt+1') },
      { id: 'split:cols', icon: 'splitCols', label: t('split_cols'), checked: settings.split === 'cols', radio: true, shortcut: sc('Ctrl+Alt+2') },
      { id: 'split:rows', icon: 'splitRows', label: t('split_rows'), checked: settings.split === 'rows', radio: true, shortcut: sc('Ctrl+Alt+3') },
      { id: 'split:grid', icon: 'splitGrid', label: t('split_grid'), checked: settings.split === 'grid', radio: true, shortcut: sc('Ctrl+Alt+4') },
      { id: 'nextPane', icon: 'nextPane', label: t('next_pane'), shortcut: 'F6', disabled: settings.split === 'none' },
      { sep: true },
      { id: 'togglePreview', icon: docKind === 'svg' ? 'fileImage' : 'eye', label: t('md_preview'), checked: canPreview && previewOn, shortcut: sc('Ctrl+Shift+M'), disabled: !canPreview },
      { id: 'html:browser', icon: 'play', label: t('html_browser'), disabled: docKind !== 'html' },
      { id: 'toggleStructure', icon: docKind === 'markdown' ? 'listTree' : 'minimap', label: t('md_outline'), checked: docKind !== 'image' && docKind !== 'media' && (isMarkdown ? !!settings.mdOutline : !!settings.minimap), disabled: docKind === 'image' || docKind === 'media' },
      { id: 'toggle:mdWysiwyg', icon: 'wysiwyg', label: 'WYSIWYG', checked: isMarkdown && !!settings.mdWysiwyg, shortcut: sc('Ctrl+Shift+W'), disabled: !isMarkdown },
      { sep: true },
      { id: 'toggleTerminal', label: t('terminal'), icon: 'terminal', checked: bottomOpen && (settings.bottomTab || 'terminal') === 'terminal', shortcut: sc('Ctrl+`') },
      { id: 'toggleLog', label: t('log_tab'), icon: 'log', checked: bottomOpen && settings.bottomTab === 'log' },
      { id: 'toggleLintPanel', label: t('lint_tab'), icon: 'lint', checked: bottomOpen && settings.bottomTab === 'lint' },
      { id: 'newTerminal', icon: 'terminalPlus', label: t('term_new'), shortcut: sc('Ctrl+Shift+`') },
      { sep: true },
      { id: 'zoomIn', label: t('zoom_in'), icon: 'zoomIn', shortcut: sc('Ctrl++') },
      { id: 'zoomOut', label: t('zoom_out'), icon: 'zoomOut', shortcut: sc('Ctrl+-') },
      { id: 'zoomReset', icon: 'zoomReset', label: t('zoom_reset'), shortcut: sc('Ctrl+0') },
      { sep: true },
      { id: 'fullscreen', label: t('fullscreen'), icon: 'fullscreen', shortcut: 'F11' },
      { sep: true },
      { id: 'toggleImageHex', icon: 'binary', label: t('img_hex_menu'), checked: !!cur && !!cur.imageHex, disabled: !cur || !isBinaryImageName(cur.name) },
    ] },
    { id: 'lang', label: t('m_lang'), labelKey: 'm_lang', icon: 'code', items: () => [
      { id: 'lang:auto', label: t('lang_auto'), checked: !!cur && !cur.language, radio: true, iconEl: <LangIcon name="auto" />, badge: 'auto' },
      { id: `lang:${PLAIN}`, label: t('lang_plain'), checked: !!cur && cur.language === PLAIN, radio: true, iconEl: <LangIcon name="plain" />, badge: 'plain' },
      { sep: true },
      ...FEATURED_LANGUAGES.map((d) => ({ id: `lang:${d.name}`, label: d.name, checked: !!cur && cur.language === d.name, radio: true, iconEl: <LangIcon name={d.name} />, badge: d.name, meta: !cur || cur.language || cur.langName !== d.name ? undefined : t('lang_auto').split(' ')[0] })),
      { sep: true },
      { id: 'languagePicker', label: `${t('m_lang')}…`, icon: 'search' },
    ] },
    { id: 'enc', label: t('m_enc'), labelKey: 'm_enc', icon: 'encoding', items: () => [
      { header: t('enc_current') },
      ...((info && info.encodings) || []).map((e) => ({ id: `enc:${e.id}`, iconEl: <LangIcon name={`enc:${e.id}`} />, badge: `enc:${e.id}`, label: e.label, checked: !!cur && cur.encoding === e.id, radio: true })),
      { sep: true },
      { id: 'reopenPicker', label: `${t('reopen_as')}…`, icon: 'reload', disabled: !cur || !cur.path },
      { sep: true },
      { header: t('eol') },
      ...EOLS.map((e) => ({ id: `eol:${e}`, iconEl: <LangIcon name={`eol:${e}`} />, badge: `eol:${e}`, label: t(`eol_${e}`), checked: !!cur && cur.eol === e, radio: true })),
    ] },
    { id: 'help', label: t('m_help'), labelKey: 'm_help', icon: 'help', items: () => [
      { id: 'openHelp', icon: 'help', label: t('help_menu'), shortcut: 'F1' },
      { id: 'tutorial', icon: 'play', label: t('tut_menu') },
      { id: 'shortcuts', label: t('shortcuts'), icon: 'keyboard' },
      { sep: true },
      { id: 'settings', label: t('settings'), icon: 'settings', shortcut: sc('Ctrl+,') },
      { id: 'about', label: t('about'), icon: 'info' },
    ] },
  ];

  const tabContextItems = (id) => {
    const d = getDoc(id);
    const i = docs.findIndex((x) => x.id === id);
    return [
      { id: 'save', label: t('save'), icon: 'fileSave' },
      { id: 'saveAs', icon: 'fileSave', label: t('save_as') },
      { id: 'reload', label: t('reload'), icon: 'reload', disabled: !d || !d.path },
      { id: 'formatDoc', icon: 'format', label: t('format_doc'), shortcut: 'Shift+Alt+F' },
      { sep: true },
      { id: 'close', label: t('close'), icon: 'close' },
      { id: 'closeOthers', icon: 'closeOthers', label: t('close_others'), disabled: docs.length < 2 },
      { id: 'closeRight', icon: 'closeRight', label: t('close_right'), disabled: i >= docs.length - 1 },
      { id: 'closeAll', icon: 'closeAll', label: t('close_all') },
      { sep: true },
      ...(d && d.kind === 'hex' && isBinaryImageName(d.name) ? [{ id: 'toggleImageHex', icon: 'binary', label: t('img_hex_menu'), checked: !!d.imageHex }, { sep: true }] : []),
      { id: 'reveal', label: t('reveal'), icon: 'explorer', disabled: !d || !d.path || !isElectron },
      { id: 'openWith', label: t('open_with'), icon: 'open', disabled: !d || !d.path || !isElectron },
      { id: 'copyPath', label: t('copy_path'), icon: 'copy', disabled: !d || !d.path },
      { id: 'copyName', icon: 'fileText', label: t('copy_name') },
    ];
  };

  const spellItems = (pos) => {
    const v = viewRef.current;
    if (!v || typeof pos !== 'number' || !settingsRef.current.spellCheck) return [];
    const hit = spellWordAt(v, pos);
    if (!hit) return [];
    const sugg = spellReady() ? spellSuggest(hit.word) : [];
    return [
      ...(sugg.length ? sugg.map((w) => ({ id: `spell:replace:${w}`, label: w, icon: 'spell' })) : [{ id: 'spell:none', label: t(spellReady() ? 'spell_none' : 'spell_loading'), icon: 'spell', disabled: true }]),
      { id: 'spell:add', label: t('spell_add', { word: hit.word }), icon: 'plus' },
      { id: 'spell:ignore', label: t('spell_ignore', { word: hit.word }), icon: 'eyeOff' },
      { sep: true },
    ];
  };
  const editorContextItems = (pos) => [
    ...spellItems(pos),
    { id: 'undo', label: t('undo'), icon: 'undo', shortcut: sc('Ctrl+Z') },
    { id: 'redo', label: t('redo'), icon: 'redo', shortcut: sc('Ctrl+Y') },
    { sep: true },
    { id: 'cut', label: t('cut'), icon: 'cut', shortcut: sc('Ctrl+X') },
    { id: 'copy', label: t('copy'), icon: 'copy', shortcut: sc('Ctrl+C') },
    { id: 'paste', label: t('paste'), icon: 'paste', shortcut: sc('Ctrl+V') },
    { id: 'delete', label: t('delete'), icon: 'delete' },
    { id: 'selectAll', icon: 'selectAll', label: t('select_all'), shortcut: sc('Ctrl+A') },
    { sep: true },
    { id: 'toggleComment', icon: 'comment', label: t('toggle_comment'), shortcut: sc('Ctrl+/') },
    { id: 'upper', icon: 'upper', label: t('upper') },
    { id: 'lower', icon: 'lower', label: t('lower') },
    { id: 'formatDoc', icon: 'format', label: t('format_doc'), shortcut: 'Shift+Alt+F' },
    { sep: true },
    { id: 'find', label: t('find'), icon: 'search', shortcut: sc('Ctrl+F') },
    { id: 'replace', label: t('replace'), icon: 'replace', shortcut: sc('Ctrl+H') },
    { id: 'gotoLine', label: t('goto_line'), icon: 'hash', shortcut: sc('Ctrl+G') },
  ];

  const statusPickers = {
    indent: () => [
      { id: 'toggle:autoIndent', icon: 'autoIndent', label: t('auto_indent'), checked: settings.autoIndent },
      { sep: true },
      { header: t('set_indent_spaces') },
      ...[2, 3, 4, 8].map((n) => ({ id: `indent:spaces-${n}`, icon: 'spaces', label: t('st_spaces', { n }), checked: settings.insertSpaces && settings.tabSize === n, radio: true })),
      { header: t('set_indent_tabs') },
      ...[2, 4, 8].map((n) => ({ id: `indent:tabs-${n}`, icon: 'tab', label: t('st_tabs', { n }), checked: !settings.insertSpaces && settings.tabSize === n, radio: true })),
    ],
    eol: () => EOLS.map((e) => ({ id: `eol:${e}`, icon: 'eol', label: t(`eol_${e}`), checked: !!cur && cur.eol === e, radio: true })),
    encoding: () => [
      { header: t('enc_current') },
      ...((info && info.encodings) || []).map((e) => ({ id: `enc:${e.id}`, icon: 'encoding', label: e.label, checked: !!cur && cur.encoding === e.id, radio: true })),
      { sep: true },
      { id: 'reopenPicker', label: `${t('reopen_as')}…`, icon: 'reload', disabled: !cur || !cur.path },
    ],
    language: () => [
      { id: 'lang:auto', label: t('lang_auto'), checked: !!cur && !cur.language, radio: true, iconEl: <LangIcon name="auto" />, badge: 'auto' },
      { id: `lang:${PLAIN}`, label: t('lang_plain'), checked: !!cur && cur.language === PLAIN, radio: true, iconEl: <LangIcon name="plain" />, badge: 'plain' },
      { sep: true },
      ...FEATURED_LANGUAGES.slice(0, 12).map((d) => ({ id: `lang:${d.name}`, label: d.name, checked: !!cur && cur.language === d.name, radio: true, iconEl: <LangIcon name={d.name} /> })),
      { sep: true },
      { id: 'languagePicker', label: `${t('m_lang')}…`, icon: 'search' },
    ],
  };

  // ── preview splitter (fraction of the pane that owns the document) ──
  const onPreviewSplitDown = (e) => {
    e.preventDefault();
    const box = e.currentTarget.parentElement && e.currentTarget.parentElement.getBoundingClientRect();
    if (!box) return;
    const move = (ev) => { const frac = Math.max(0.2, Math.min(0.8, 1 - (ev.clientX - box.left) / box.width)); setSettings({ mdPreviewWidth: frac }); };
    // An <iframe> (the HTML preview) would take the mouse as soon as the pointer crosses it and the drag would stop:
    // pointer events are switched off on every iframe for the duration of the drag.
    document.body.classList.add('dragging');
    const up = () => { document.body.classList.remove('dragging'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { mdPreviewWidth: settingsRef.current.mdPreviewWidth }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Markdown columns (structure | editor | WYSIWYG | preview). A drag moves only the two
  // columns that share that divider. Opening or closing the editor, WYSIWYG or preview
  // resets those three to the same weight (see changeSettings).
  const onMdSplitDown = (e) => {
    e.preventDefault();
    const left = e.currentTarget.previousElementSibling;
    const right = e.currentTarget.nextElementSibling;
    if (!left || !right) return;
    const lk = left.dataset.col;
    const rk = right.dataset.col;
    if (!lk || !rk) return;
    const x0 = e.clientX;
    const lw0 = left.getBoundingClientRect().width;
    const total = lw0 + right.getBoundingClientRect().width;
    if (total < 40) return;
    const start = mdColWeights(settingsRef.current.mdColWeights);
    const sum = start[lk] + start[rk];
    const lo = Math.min(120, total / 2);
    document.body.classList.add('dragging', 'dragging-x');
    const move = (ev) => {
      const nextLeft = Math.max(lo, Math.min(total - lo, lw0 + (ev.clientX - x0)));
      const share = nextLeft / total;
      setSettings({ mdColWeights: { ...start, [lk]: sum * share, [rk]: sum * (1 - share) } });
    };
    const up = () => {
      document.body.classList.remove('dragging', 'dragging-x');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      call('session.save', { mdColWeights: settingsRef.current.mdColWeights }).catch(() => {});
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ── splitters between the editor panes (cols / rows / grid): drag to resize, kept as splitX / splitY ──
  const panesElRef = useRef(null);
  // split = multi: n panes in a balanced grid (columns = ceil(√n), rows as needed; the last pane spans what is
  // left of its row), column widths / row heights as fractions, a splitter between every two.
  const multi = settings.split === 'multi' ? multiGrid(panes.length) : null;
  const fracsOf = (arr, n) => (Array.isArray(arr) && arr.length === n ? arr : Array(n).fill(1 / n));
  const colFracs = multi ? fracsOf(settings.colFracs, multi.cols) : [];
  const rowFracs = multi ? fracsOf(settings.rowFracs, multi.rows) : [];
  const onFracSplitDown = (key, fracs, i, axis) => (e) => {
    e.preventDefault();
    const box = panesElRef.current && panesElRef.current.getBoundingClientRect();
    if (!box) return;
    const p0 = axis === 'x' ? e.clientX : e.clientY, f0 = fracs.slice();
    document.body.classList.add('dragging', axis === 'x' ? 'dragging-x' : 'dragging-y');
    const move = (ev) => {
      const d = ((axis === 'x' ? ev.clientX : ev.clientY) - p0) / (axis === 'x' ? box.width : box.height);
      const a = Math.max(0.1, Math.min(f0[i] + f0[i + 1] - 0.1, f0[i] + d));
      const next = f0.slice(); next[i] = a; next[i + 1] = f0[i] + f0[i + 1] - a;
      setSettings({ [key]: next });
    };
    const up = () => { document.body.classList.remove('dragging', 'dragging-x', 'dragging-y'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { [key]: settingsRef.current[key] }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const cum = (fr, i) => fr.slice(0, i + 1).reduce((a, b) => a + b, 0) * 100;
  const onPaneSplitDown = (axis) => (e) => {
    e.preventDefault();
    const box = panesElRef.current && panesElRef.current.getBoundingClientRect();
    if (!box) return;
    document.body.classList.add('dragging', axis === 'y' ? 'dragging-y' : 'dragging-x');
    const move = (ev) => {
      const frac = axis === 'x' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      setSettings({ [axis === 'x' ? 'splitX' : 'splitY']: Math.max(0.15, Math.min(0.85, frac)) });
    };
    const up = () => { document.body.classList.remove('dragging', 'dragging-x', 'dragging-y'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { splitX: settingsRef.current.splitX, splitY: settingsRef.current.splitY }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ── sidebar splitter ──
  // The sidebar is never narrower than its header needs (the title and every
  // icon button visible): the Sidebar measures that (onMinWidth) whenever the
  // language or the buttons change, and the width is clamped to it.
  const [sidebarMin, setSidebarMin] = useState(160);
  const sidebarMinRef = useRef(160);
  const onSidebarMin = useCallback((px) => { const m = Math.max(160, Math.ceil(px)); if (m === sidebarMinRef.current) return; sidebarMinRef.current = m; setSidebarMin(m); setSidebarWidth((w) => Math.max(m, w)); }, []);
  const onSplitDown = (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = sidebarWidth;
    const move = (ev) => setSidebarWidth(Math.max(sidebarMinRef.current, Math.min(600, w0 + ev.clientX - x0)));
    document.body.classList.add('dragging');
    const up = () => { document.body.classList.remove('dragging'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); schedulePersist(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // The properties panel's left edge: dragging it widens the panel (the editor gets the rest).
  const onPropsResizeDown = (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = settingsRef.current.propsWidth || 300;
    const move = (ev) => setSettings({ propsWidth: Math.max(220, Math.min(620, w0 - (ev.clientX - x0))) });
    document.body.classList.add('dragging');
    const up = () => { document.body.classList.remove('dragging'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { propsWidth: settingsRef.current.propsWidth }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ── smoke-test / automation hook ──
  useEffect(() => {
    window.__med = {
      get state() { return { docs: docsRef.current, activeId: activeIdRef.current, settings: settingsRef.current, folder, find: !!find, dialog: dialog ? dialog.type : null, cursor }; },
      action, openFiles, openPath, newUntitled, activate, focusPane, showInPane, formatDoc, saveImage, exportImage: async (src, opts) => encodeImage((await analyzeImage(src)).canvas, opts), get panes() { return panesRef.current.map((p, i) => ({ docId: p.docId, active: i === activePaneRef.current })); }, setText: (text) => { const v = viewRef.current; if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); },
      getText: () => (viewRef.current ? viewRef.current.state.doc.toString() : ''), setFolder: (p) => setFolder(p), view: () => viewRef.current, closeDialog,
      get menus() { return menus.map((m) => ({ id: m.id, items: m.items() })); }, menuIcons: withMenuIcons,
    };
  });

  const initialState = useMemo(() => createState('', SETTINGS_DEFAULTS, handlers), [handlers]);
  const onPaneView = useCallback((key, v) => {
    const i = panesRef.current.findIndex((p) => p.key === key);
    const pane = i >= 0 ? panesRef.current[i] : null;
    if (!v) {
      const old = paneViews.current.get(key);
      if (old && pane && pane.docId != null && getDoc(pane.docId)) statesRef.current.set(pane.docId, old.state);
      paneViews.current.delete(key);
      if (viewRef.current === old) { viewRef.current = null; setView(null); }
      setPaneViewEpoch((n) => n + 1);
      return;
    }
    paneViews.current.set(key, v);
    setPaneViewEpoch((n) => n + 1);
    if (pane && pane.docId != null) {
      const sib = panesRef.current.find((p) => p.key !== key && p.docId === pane.docId);
      const sv = sib ? paneViews.current.get(sib.key) : null;
      const s = sv ? sv.state : statesRef.current.get(pane.docId);
      loadViewState(v, s || v.state);
    }
    if (i === activePaneRef.current) { viewRef.current = v; setView(v); if (pane && pane.docId != null) { activeIdRef.current = pane.docId; const s = v.state; setCursor(cursorInfo(s)); } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openPaths = useMemo(() => new Set(docs.map((d) => d.path).filter(Boolean)), [docs]);
  // What the prompt's session / os segments show (app.info): one object per app info, so the transcripts are not re-rendered for nothing.
  const termEnv = useMemo(() => ({ home: info ? info.home : '', user: info ? info.user : '', host: info ? info.hostname : '', platform: info ? info.platform : '' }), [info]);
  const toolbarState = {
    dirty: !!cur && cur.dirty, anyDirty: docs.some((d) => d.dirty), canFormat, formatter: fmtInfo, formatterItems, formatTip, zoom, docKind,
    canPreview, previewOn, startOpen,
    canWysiwyg: isMarkdown, wysiwygOn: isMarkdown && !!settings.mdWysiwyg,
    canRun: isHtml,
    structureOn: docKind === 'image' || docKind === 'media' ? false : (isMarkdown ? !!settings.mdOutline : !!settings.minimap), canStructure: docKind !== 'image' && docKind !== 'media',
  };

  // Before boot the app is a single line of text — but the two dialogs that
  // `ask()` can raise while the session is being restored (a file handed over
  // on the command line, an open that failed) must be mounted here too: an
  // awaited dialog with nothing to answer it leaves the progress popup up for good.
  if (!booted) return (
    <>
      <div className="boot">{t('ready')}…</div>
      {dialog && dialog.type === 'confirm' && <ConfirmDialog title={dialog.title} message={dialog.message} buttons={dialog.buttons} icon={dialog.icon} kind={dialog.kind} detail={dialog.detail} onResult={closeDialog} />}
      {dialog && dialog.type === 'error' && <ErrorDialog title={dialog.title} message={dialog.message} error={dialog.error} onClose={() => closeDialog('ok')} />}
      <ProgressHost />
    </>
  );

  return (
    <div className="app">
      <MenuBar menus={menus} onAction={action} theme={settings.theme} controls={!settings.toolbarVisible} startOpen={startOpen} panels={panelStates} />
      {settings.toolbarVisible && <Toolbar onAction={action} onSetting={changeSettings} settings={settings} state={toolbarState} />}
      <div className="body">
        {/* sidebar + editor side by side; the bottom panel below spans the whole window */}
        <div className="body-row">
        {settings.sidebarVisible && settings.sidebarCollapsed && <PanelRail side="left" icon="folder" title={t('sb_title')} onExpand={() => changeSettings({ sidebarCollapsed: false })} />}
        {settings.sidebarVisible && !settings.sidebarCollapsed && (
          <>
            <div className="sidebar-column" ref={sidebarColumnRef} style={{ width: Math.max(sidebarWidth, sidebarMin), minWidth: sidebarMin, '--search-share': settings.searchVisible ? settings.searchRatio : 0 }}>
              <Sidebar onMinWidth={onSidebarMin} folder={folder} activePath={cur && cur.path} openPaths={openPaths} showHidden={showHidden} searchOn={settings.searchVisible} onToggleSearch={() => (settings.searchVisible ? changeSettings({ searchVisible: false }) : findInFiles())}
                onToggleHidden={() => changeSettings({ treeShowHidden: !showHidden })} onOpenFile={(p) => openPath(p)} onOpenFolder={openFolderDialog}
                onCloseFolder={() => action('closeFolder')} onAction={sidebarAction} refreshKey={sbRefresh} onCollapse={() => changeSettings({ sidebarCollapsed: true })} />
              {settings.searchVisible && (
                <SearchPanel folder={folder} request={searchRequest} searchOpen={searchOpenDocs} onOpen={openSearchHit} onClose={() => changeSettings({ searchVisible: false })}
                  onResizeStart={onSearchResizeStart} />
              )}
            </div>
            <div className="v-splitter" onMouseDown={onSplitDown} />
          </>
        )}
        <div className="editor-column">
        <div className="editor-area">
          <TabBar docs={docs} activeId={activeId} onActivate={activate} onClose={(id) => closeDocs([id])} onNew={() => newUntitled()}
            onReorder={(from, to) => { setDocs((ds) => { const a = ds.slice(); const i = a.findIndex((d) => d.id === from), j = a.findIndex((d) => d.id === to); const [m] = a.splice(i, 1); a.splice(j, 0, m); return a; }); schedulePersist(); }}
            onAction={(id, docId) => action(id, docId)} onContextItems={tabContextItems} />
          {isMarkdown && <MarkdownBar onAction={action} wysiwygOn={!!settings.mdWysiwyg} outlineOn={!!settings.mdOutline} />}
          {(isSvg || isBinaryImage) && <ImageBar onAction={action} svg={isSvg} imageHex={!!cur.imageHex} />}
          {find && view && !(cur && cur.kind === 'hex') && <FindBar key={find.key} view={view} mode={find.mode} initial={find.initial} docVersion={docVersion} onClose={() => action('closeFind')} onModeChange={(mode) => setFind({ ...find, mode })} />}
          <div className="editor-split">
            <div className={`panes ${settings.split || 'none'}`} ref={panesElRef} style={{ '--split-x': settings.splitX || 0.5, '--split-y': settings.splitY || 0.5, ...(multi ? { gridTemplateColumns: colFracs.map((f) => `minmax(0, ${f}fr)`).join(' '), gridTemplateRows: rowFracs.map((f) => `minmax(0, ${f}fr)`).join(' ') } : {}) }}>
              {multi && colFracs.slice(0, -1).map((_, i) => <div key={`x${i}`} className="pane-splitter x" style={{ left: `calc(${cum(colFracs, i)}% - 3px)` }} onMouseDown={onFracSplitDown('colFracs', colFracs, i, 'x')} title="↔" />)}
              {multi && rowFracs.slice(0, -1).map((_, i) => <div key={`y${i}`} className="pane-splitter y" style={{ top: `calc(${cum(rowFracs, i)}% - 3px)` }} onMouseDown={onFracSplitDown('rowFracs', rowFracs, i, 'y')} title="↕" />)}
              {settings.split === 'cols' || settings.split === 'grid' ? <div className="pane-splitter x" onMouseDown={onPaneSplitDown('x')} title="↔" /> : null}
              {settings.split === 'rows' || settings.split === 'grid' ? <div className="pane-splitter y" onMouseDown={onPaneSplitDown('y')} title="↕" /> : null}
              {panes.map((p, i) => {
                const pd = p.docId != null ? getDoc(p.docId) : null;
                const paneView = paneViews.current.get(p.key);
                const previewWidth = `${Math.round(settings.mdPreviewWidth * 100)}%`;
                const previewBase = pd && pd.path ? dirName(pd.path) : folder || '';
                const showMd = !!(pd && paneView && paneViewEpoch >= 0 && pd.kind !== 'hex' && pd.langName === 'Markdown' && settings.mdPreview);
                const showOutline = !!(pd && paneView && pd.kind !== 'hex' && pd.langName === 'Markdown' && settings.mdOutline);
                const showHtml = !!(pd && paneView && pd.kind !== 'hex' && pd.langName === 'HTML' && settings.htmlPreview);
                const showSvg = !!(pd && paneView && pd.kind !== 'hex' && isSvgName(pd.name) && settings.imagePreview);
                const mdLayout = !!(pd && paneView && pd.kind !== 'hex' && pd.langName === 'Markdown');
                const showWysiwyg = !!(mdLayout && settings.mdWysiwyg);
                const colW = mdColWeights(settings.mdColWeights);
                return (
                  <div key={p.key} className={`pane ${i === activePane ? 'active' : ''}`} style={multi && i === panes.length - 1 && panes.length % multi.cols ? { gridColumn: `span ${multi.cols - (panes.length % multi.cols) + 1}` } : settings.split === 'grid' && panes.length === 3 && i === 2 ? { gridColumn: '1 / -1' } : undefined} onMouseDownCapture={() => { if (activePaneRef.current !== i) focusPane(i, { focus: false }); }}>
                    {panes.length > 1 && (
                      <div className="pane-head">
                        <button className="pane-title ellipsis" title={pd ? pd.path || pd.name : t('pane_empty')} onClick={(e) => openPaneMenu(i, e.currentTarget)}>
                          {pd ? <>{pd.name}{pd.dirty ? ' ●' : ''}</> : <span className="muted">{t('pane_empty')}</span>}<Icon name="chevronDown" size={12} />
                        </button>
                        <span className="spacer" />
                        {pd && isBinaryImageName(pd.name) && (
                          <button className={`icon-btn ${pd.imageHex ? 'on' : ''}`} title={t('img_hex_tip')}
                            onClick={() => { ensureHexReader(pd); patchDoc(pd.id, { imageHex: !pd.imageHex }); }}>
                            <Icon name="binary" size={13} />
                          </button>
                        )}
                        {pd ? <button className="icon-btn" title={t('pane_close_doc')} onClick={() => closePaneAndDoc(i)}><Icon name="close" size={13} /></button>
                          : <button className="icon-btn" title={t('pane_close')} onClick={() => closePane(i)}><Icon name="close" size={13} /></button>}
                      </div>
                    )}
                    {panes.length > 1 && p.docId == null && (
                      <div className="pane-empty" onContextMenu={(e) => { e.preventDefault(); openPaneMenu(i, null, { x: e.clientX, y: e.clientY }); }}><Icon name="file" size={26} /><p>{t('pane_empty')}</p><div className="pane-empty-btns"><button className="btn" onClick={(e) => openPaneMenu(i, e.currentTarget)}>{t('pane_pick')}</button><button className="btn" onClick={() => closePane(i)}>{t('pane_close')}</button></div></div>
                    )}
                    <div className={`pane-body${mdLayout ? ' md-layout' : ''}`} style={mdLayout ? undefined : { '--outline-grow': showOutline ? 1.25 : 0 }}>
                    {mdLayout ? (
                      <>
                        {showOutline && (
                          <div className="md-col" data-col="outline" style={{ flex: `${colW.outline} 1 0%` }}>
                            <Outline view={paneView} docVersion={docVersion} cursorPos={i === activePane ? cursor.pos : paneView.state.selection.main.head} onClose={() => changeSettings({ mdOutline: false })} />
                          </div>
                        )}
                        {showOutline && <div className="v-splitter" onMouseDown={onMdSplitDown} />}
                        <div className="md-col" data-col="editor" style={{ flex: `${colW.editor} 1 0%` }}>
                          <div className="md-col-head">{t('md_edit')}</div>
                          <EditorPane initialState={initialState} onView={(v) => onPaneView(p.key, v)} onDropFiles={dropFiles} contextItems={editorContextItems} onAction={action}
                            fontFamily={settings.fontFamily} fontSize={settings.fontSize} lineHeight={settings.lineHeight} empty={!docs.length || p.docId == null || (pd && (pd.kind === 'hex' || pd.kind === 'media'))}
                            minimap={false} version={`${p.docId}:${docVersion}:${settings.theme}:${cursor.line}`} />
                        </div>
                        {showWysiwyg && <div className="v-splitter" onMouseDown={onMdSplitDown} />}
                        {showWysiwyg && (
                          <div className="md-col" data-col="wysiwyg" style={{ flex: `${colW.wysiwyg} 1 0%` }}>
                            <div className="md-col-head"><span className="md-col-title ellipsis">WYSIWYG</span><span className="spacer" /><button type="button" className="icon-btn md-close" title={t('close')} aria-label={t('close')} onClick={() => changeSettings({ mdWysiwyg: false })}><Icon name="close" size={13} /></button></div>
                            <MarkdownWysiwyg sourceView={paneView} base={previewBase} syncs={mdLiveSyncs} views={wysiwygViews}
                              fontFamily={settings.fontFamily} fontSize={settings.fontSize} lineHeight={settings.lineHeight} />
                          </div>
                        )}
                        {showMd && settings.previewCollapsed && <PanelRail side="right" icon="eye" title={t('md_preview')} onExpand={() => changeSettings({ previewCollapsed: false })} />}
                        {showMd && !settings.previewCollapsed && <div className="v-splitter" onMouseDown={onMdSplitDown} />}
                        {showMd && !settings.previewCollapsed && (
                          <div className="md-col" data-col="preview" style={{ flex: `${colW.preview} 1 0%` }}>
                            <div className="md-col-head"><Icon name="eye" size={14} className="panel-title-icon" /><span className="md-col-title ellipsis">{t('md_preview')}</span><span className="spacer" /><CollapseButton side="right" onClick={() => changeSettings({ previewCollapsed: true })} /></div>
                            <Preview view={paneView} docVersion={docVersion} cursorPos={i === activePane ? cursor.pos : paneView.state.selection.main.head} onAction={action} onSaveImage={saveImage} onMessage={setMessage} base={previewBase} width={previewWidth} />
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <EditorPane initialState={initialState} onView={(v) => onPaneView(p.key, v)} onDropFiles={dropFiles} contextItems={editorContextItems} onAction={action}
                          fontFamily={settings.fontFamily} fontSize={settings.fontSize} lineHeight={settings.lineHeight} empty={!docs.length || p.docId == null || (pd && (pd.kind === 'hex' || pd.kind === 'media'))}
                          minimap={settings.minimap && !(pd && isBinaryImageName(pd.name))} version={`${p.docId}:${docVersion}:${settings.theme}:${cursor.line}`} />
                        {(showHtml || showSvg) && settings.previewCollapsed && <PanelRail side="right" icon="eye" title={t('md_preview')} onExpand={() => changeSettings({ previewCollapsed: false })} />}
                        {(showHtml || showSvg) && !settings.previewCollapsed && (
                          <>
                            <div className="v-splitter" onMouseDown={onPreviewSplitDown} />
                            {/* the right panel: a header (icon, title, collapse) over the HTML page or the SVG picture */}
                            <div className="pv-col" style={{ flex: `0 0 ${previewWidth}` }}>
                              <div className="md-col-head"><Icon name="eye" size={14} className="panel-title-icon" /><span className="md-col-title ellipsis">{t('md_preview')}</span><span className="spacer" /><CollapseButton side="right" onClick={() => changeSettings({ previewCollapsed: true })} /></div>
                              {showHtml && <HtmlPreview view={paneView} docVersion={docVersion} base={previewBase} name={pd.name} width={null} />}
                              {showSvg && <ImagePreview view={paneView} docVersion={docVersion} path={pd.path} name={pd.name} mtime={pd.mtime} width={null} />}
                            </div>
                          </>
                        )}
                      </>
                    )}
                    {pd && pd.kind === 'media' && (
                      <div className="pane-media"><MediaPlayer path={pd.path} name={pd.name} /></div>
                    )}
                    {pd && pd.kind === 'hex' && isBinaryImageName(pd.name) && (
                      <div className="pane-media"
                        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
                        onDrop={(e) => { e.preventDefault(); const files = Array.from(e.dataTransfer.files || []); if (files.length) dropFiles(files, null); }}>
                        <ImagePreview fill path={pd.path} name={pd.name} mtime={pd.mtime} />
                        {pd.imageHex && ensureHexReader(pd) && (
                          <HexView read={hexRef.current.get(pd.id)} version={pd.mtime} name={pd.name} size={pd.size} fontSize={settings.fontSize}
                            width={`${Math.round((settings.mdPreviewWidth || 0.5) * 100)}%`}
                            onClose={() => patchDoc(pd.id, { imageHex: false })} onMessage={setMessage} />
                        )}
                      </div>
                    )}
                    {pd && pd.kind === 'hex' && !isBinaryImageName(pd.name) && ensureHexReader(pd) && (
                      <div className="pane-media">
                        <HexView read={hexRef.current.get(pd.id)} version={pd.mtime} name={pd.name} size={pd.size} fontSize={settings.fontSize}
                          onMessage={setMessage} />
                      </div>
                    )}
                    </div>
                  </div>
                );
              })}
            </div>
            {paneMenu && panes[paneMenu.i] && (
              <ContextMenu anchorEl={paneMenu.el || undefined} x={paneMenu.x || 0} y={paneMenu.y || 0} className="pane-menu" items={[
                { header: t('pane_open_docs') },
                ...docs.map((d) => ({ id: `doc:${d.id}`, label: d.name + (d.dirty ? ' ●' : ''), meta: (() => { const j = paneOfDoc(d.id); return j >= 0 && j !== paneMenu.i ? t('pane_in', { n: j + 1 }) : undefined; })(), checked: panes[paneMenu.i].docId === d.id, radio: true, iconEl: <LangIcon name={d.langName || 'plain'} /> })),
                ...(paneMenu.files ? [
                  { sep: true },
                  { header: t('pane_folder_files', { name: baseName(paneMenu.dir) }) },
                  ...(paneMenu.files.length ? paneMenu.files.filter((f) => !docs.some((d) => samePath(d.path, f.path))).map((f) => ({ id: `file:${f.path}`, label: f.name, icon: 'file' })) : [{ id: 'none', icon: 'file', label: t('pane_folder_empty'), disabled: true }]),
                ] : []),
                { sep: true },
                { id: 'open', label: t('open_file'), icon: 'fileOpen' },
              ]}
                onClose={() => setPaneMenu(null)} onPick={(id) => { const i = paneMenu.i; setPaneMenu(null); paneMenuPick(i, id); }} />
            )}
          </div>
        </div>
        </div>
        {/* the right panel: properties of the document and of the symbol under the cursor */}
        {settings.propsVisible && settings.propsCollapsed && <PanelRail side="right" icon="properties" title={t('props_title')} onExpand={() => changeSettings({ propsCollapsed: false })} />}
        {settings.propsVisible && !settings.propsCollapsed && (
          <PropertiesPanel doc={cur} view={cur && cur.kind !== 'hex' && cur.kind !== 'media' ? view : null} docVersion={docVersion} cursorPos={cursor.pos} settings={settings} onSettings={changeSettings}
            onAction={action} menuItems={{ lang: () => menus.find((m) => m.id === 'lang').items(), enc: () => menus.find((m) => m.id === 'enc').items() }}
            lint={cur ? cur.lint : null} width={settings.propsWidth || 300} onCollapse={() => changeSettings({ propsCollapsed: true })} onResizeStart={onPropsResizeDown} />
        )}
        </div>
        {startOpen && (
          <StartPage settings={settings} recent={recent} onAction={action} onSettings={changeSettings} onScreen={(patch) => changeSettings({ startScreen: { ...(settings.startScreen || {}), ...patch } })} />
        )}
        {tutorialOn && <Tutorial onPlace={onTutorialPlace} onClose={() => setTutorialOn(false)} />}
        {(settings.showTerminal || settings.showLog || settings.showLint) && (
          <TerminalPanel terms={terms} activeId={activeTerm} shells={shells} height={settings.termHeight} onResizeStart={onTermResizeStart}
            onActivate={setActiveTerm} onNew={(shell) => newTerminal(shell)} onClose={closeTerminal} onHide={() => changeSettings(hideBottomPanel())} collapsed={!!settings.bottomCollapsed} onCollapse={() => changeSettings({ bottomCollapsed: !settings.bottomCollapsed })}
            onExit={reviveTerminal} onSettings={() => action('termSettings')} prompt={settings.prompt} env={termEnv} termEol={settings.termEol} termCr={settings.termCr} termColor={settings.termColor !== false}
            panel={activeBottomTab(settings)} panels={{ terminal: !!settings.showTerminal, log: !!settings.showLog, lint: !!settings.showLint }}
            onPanel={(tab) => { changeSettings({ bottomTab: tab, bottomCollapsed: false }); if (tab === 'terminal' && !terms.length) newTerminal(); if (tab === 'lint' && settings.lint && activeIdRef.current != null) runLint(activeIdRef.current); }}
            lintDoc={cur} lint={cur ? cur.lint : null} lintEnabled={!!settings.lint}
            onLintGoto={(d) => { withView((vw) => { const ln = Math.min(Math.max(1, d.line || 1), vw.state.doc.lines); const line = vw.state.doc.line(ln); const pos = Math.min(line.from + Math.max(0, (d.col || 1) - 1), line.to); vw.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) }); vw.focus(); }); }}
            onLintRefresh={() => { if (activeIdRef.current != null) runLint(activeIdRef.current); }} onLintSettings={() => action('lintSettings')}
            logEntries={appLog} onLogClear={() => setAppLog([])} />
        )}
      </div>
      {settings.statusBarVisible && (
        <StatusBar message={message} cursor={cursor} settings={settings} zoom={zoom} pickers={statusPickers} onAction={action} lint={cur ? cur.lint : null}
          doc={cur ? { ...cur, encodingLabel: encodingLabel(cur.encoding) } : null} />
      )}

      {dialog && dialog.type === 'confirm' && <ConfirmDialog title={dialog.title} message={dialog.message} buttons={dialog.buttons} icon={dialog.icon} kind={dialog.kind} detail={dialog.detail} onResult={closeDialog} />}
      {dialog && dialog.type === 'error' && <ErrorDialog title={dialog.title} message={dialog.message} error={dialog.error} onClose={() => closeDialog('ok')} />}
      {dialog && dialog.type === 'prompt' && <PromptDialog title={dialog.title} label={dialog.label} initial={dialog.initial} okLabel={dialog.okLabel} icon={dialog.icon} validate={dialog.validate} onResult={closeDialog} />}
      {dialog && dialog.type === 'about' && <AboutDialog info={info} onClose={closeDialog} />}
      {dialog && dialog.type === 'shortcuts' && <ShortcutsDialog onClose={closeDialog} />}
      {dialog && dialog.type === 'settings' && <SettingsDialog initialTab={dialog.tab} settings={settings} encodings={(info && info.encodings) || []} shells={shells} formatDir={cur && cur.path ? dirName(cur.path) : folder || ''} onChange={changeSettings} onClose={closeDialog} tools={fmtTools} onTools={setFmtTools} />}
      {dialog && dialog.type === 'goto' && <GotoLineDialog lines={cursor.lines} current={cursor.line} onClose={closeDialog} onGo={(l, c) => { closeDialog(); withView((v) => commands.gotoLine(v, l, c)); }} />}
      {dialog && dialog.type === 'language' && <LanguagePicker current={(getDoc(dialog.docId) || {}).language || 'auto'} onClose={closeDialog} onPick={(name) => { closeDialog(); setDocLanguage(dialog.docId, name); }} />}
      {dialog && dialog.type === 'encoding' && <EncodingPicker title={t('reopen_as')} encodings={(info && info.encodings) || []} current={cur && cur.encoding} onClose={closeDialog} onPick={(id) => { closeDialog(); reopenWith(activeIdRef.current, id); }} />}
      {dialog && dialog.type === 'install' && <InstallDialog tool={dialog.tool} jobId={dialog.jobId} installRuntime={!!dialog.installRuntime} doneLabel={t('inst_use')} onResult={closeDialog} />}
      {dialog && dialog.type === 'printPreview' && <PrintPreviewDialog html={dialog.html} title={dialog.title} path={dialog.path} lang={dialog.lang} text={dialog.text} lineHtml={dialog.lineHtml} code={dialog.code} settings={settings} onPrintOpts={changeSettings} onResult={closeDialog} />}
      {dialog && dialog.type === 'imageExport' && <ImageExportDialog src={dialog.src} alt={dialog.alt} onResult={closeDialog} />}
      {dialog && dialog.type === 'mdImage' && <ImageDialog base={cur && cur.path ? dirName(cur.path) : folder || ''} home={info && info.home} sep={(info && info.sep) || '/'}
        onResult={(text) => { closeDialog(); if (!text) return; withView((vw) => { const r = vw.state.selection.main; vw.dispatch({ changes: { from: r.from, to: r.to, insert: text }, selection: { anchor: r.from + text.length }, scrollIntoView: true }); }); }} />}
      {dialog && dialog.type === 'file' && <FileDialog kind={dialog.kind} startPath={dialog.opts.defaultPath || folder || (info && info.home)} defaultName={dialog.opts.name} sep={(info && info.sep) || '/'} onResult={closeDialog} />}
      <ProgressHost />
    </div>
  );
}
