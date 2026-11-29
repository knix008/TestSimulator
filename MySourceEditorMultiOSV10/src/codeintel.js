// Code intelligence (Source Insight) over the Rust core's symbol database: the outline of the active file (symbol
// window), symbol colouring, completion, the hover card, jump to definition (F12, Ctrl+click), references, the
// context window's definition preview, the symbol the caret is in, and the navigation history (Alt+← / Alt+→).
import { call as core } from './core/core.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { highlightLines } from './editor/highlight.js';
import { userLanguage } from './editor/languages.js';
import { functionList } from './domain/wordfile.js';
import { escapeHtml as h } from './ui/dom.js';

export const KIND_ICON = {
  function: 'symFunction', method: 'symMethod', prototype: 'symPrototype', class: 'symClass', struct: 'symStruct', union: 'symStruct', enum: 'symEnum',
  enumerator: 'symEnumMember', interface: 'symInterface', trait: 'symInterface', impl: 'symImpl', extension: 'symImpl', namespace: 'symNamespace', module: 'symNamespace',
  package: 'symNamespace', macro: 'symMacro', typedef: 'symTypedef', variable: 'symVariable', constant: 'symConstant', field: 'symField', property: 'symProperty',
  heading: 'symHeading', section: 'symSection', key: 'symKey', selector: 'symSelector', label: 'symLabel', target: 'symTarget', table: 'symTable', view: 'symTable',
  index: 'symKey', procedure: 'symFunction', trigger: 'symFunction', stage: 'symSection', element: 'symElement',
};
export const kindIcon = (kind) => KIND_ICON[kind] ?? 'symVariable';
export const kindLabel = (kind) => t(`kind.${kind}`, null, kind);

/**
 * app: { docs, projects, settings(), notify(kind, text), openIndexed(path, { line, col, len }), indexKey(tab), changed(what) — 'outline' | 'context' | 'relations',
 *        openSuggest(options), activeTab() }
 */
export function createCodeIntel(app) {
  const st = { history: [], future: [], context: null, contextWord: null, timers: {}, lastOutline: new WeakMap() };

  const debounce = (key, ms, fn) => { clearTimeout(st.timers[key]); st.timers[key] = setTimeout(fn, ms); };

  // ───────── outline and symbol colours

  async function refreshOutline(tab, { now = false } = {}) {
    if (tab?.kind !== 'text') return;
    const run = async () => {
      const text = tab.editor.text();
      if (text.length > app.settings().largeFileMb * 1048576) { tab.outline = []; app.changed('outline'); return; }
      try {
        const user = String(tab.doc.lang).startsWith('user:') ? userLanguage(tab.doc.lang) : null;
        // a user language (UltraEdit wordfile): its function strings are the symbol list
        const r = user ? { symbols: functionList(user, text).map((s) => { const lineText = text.split('\n', s.line).pop() ?? ''; return { name: s.name, kind: s.kind, line: s.line, col: Math.max(0, lineText.indexOf(s.name)), endLine: s.line, depth: 0, signature: lineText.trim() }; }) } : await core('parse', { text, lang: tab.doc.lang, path: tab.doc.name });
        tab.outline = r.symbols;
        app.changed('outline');
        await refreshColors(tab);
      } catch { /* a parse error leaves the old outline */ }
    };
    if (now) await run(); else debounce(`outline:${tab.id}`, 450, run);
  }

  async function refreshColors(tab) {
    if (tab?.kind !== 'text' || app.settings().symbolColors === false) return;
    const map = new Map(await app.projects.symbolNames());
    for (const s of tab.outline ?? []) if (!['heading', 'key', 'section', 'selector', 'element', 'label'].includes(s.kind) && !map.has(s.name)) map.set(s.name, s.kind);
    tab.editor.setSymbols(map);
  }

  /** The innermost symbol with a body around a line (shown in the status bar, selected in the symbol window). */
  function symbolAt(tab, line) {
    let best = null;
    for (const s of tab?.outline ?? []) {
      if (s.line <= line && (s.endLine ?? s.line) >= line && !['variable', 'field', 'enumerator', 'constant', 'key'].includes(s.kind)) {
        if (!best || s.depth >= best.depth && s.line >= best.line) best = s;
      }
    }
    return best;
  }

  // ───────── completion and hover

  async function complete(tab, prefix) {
    const items = await core('complete', { prefix, limit: 60 }).catch(() => []);
    const seen = new Set(items.map((i) => i.label));
    for (const s of tab?.outline ?? []) if (s.name.toLowerCase().startsWith(prefix.toLowerCase()) && !seen.has(s.name) && s.name !== prefix) { seen.add(s.name); items.unshift({ label: s.name, kind: s.kind, detail: s.signature }); }
    return items;
  }

  async function definitionsOf(word, tab) {
    const path = app.indexKey(tab);
    const defs = await core('definitions', { name: word, path }).catch(() => []);
    if (defs.length) return defs;
    // not in the index (an unsaved document): the active file's own outline
    return (tab?.outline ?? []).filter((s) => s.name === word).map((s) => ({ ...s, path, local: true }));
  }

  async function hover(tab, word) {
    const defs = (await definitionsOf(word, tab)).slice(0, 4);
    if (!defs.length) return null;
    const rows = defs.map((d) => `<div class="tip-row">${icon(kindIcon(d.kind))}<b>${h(kindLabel(d.kind))}</b> <code>${h(d.signature || d.name)}</code><div class="muted">${h(d.parent ? `${d.parent} · ` : '')}${h(shortPath(d.path))}:${d.line}</div></div>`).join('');
    return { html: `${rows}<div class="tip-foot muted">${h(t('tip.jumpHint'))}</div>` };
  }

  const shortPath = (p) => String(p ?? '').split('/').slice(-3).join('/');

  // ───────── navigation

  function here() {
    const tab = app.activeTab();
    if (tab?.kind !== 'text') return null;
    const c = tab.editor.cursor();
    return { tabId: tab.id, path: app.indexKey(tab), line: c.line, col: c.col };
  }

  function pushHistory() {
    const at = here();
    if (!at) return;
    const last = st.history.at(-1);
    if (last && last.path === at.path && Math.abs(last.line - at.line) < 3) return;
    st.history.push(at);
    if (st.history.length > 100) st.history.shift();
    st.future = [];
  }

  async function goTo(at) {
    const tab = app.docs.tabs.find((x) => x.id === at.tabId);
    if (tab) { app.docs.activate(tab.id); tab.editor.gotoLine(at.line, at.col); return true; }
    if (at.path) return Boolean(await app.openIndexed(at.path, { line: at.line, col: at.col }));
    return false;
  }

  async function back() {
    const at = st.history.pop();
    if (!at) return app.notify('info', t('nav.noBack'));
    const now = here();
    if (now) st.future.push(now);
    await goTo(at);
  }

  async function forward() {
    const at = st.future.pop();
    if (!at) return app.notify('info', t('nav.noForward'));
    const now = here();
    if (now) st.history.push(now);
    await goTo(at);
  }

  async function openDefinition(d) {
    pushHistory();
    const tab = app.activeTab();
    if (d.local || d.path === app.indexKey(tab)) { tab.editor.gotoLine(d.line, (d.col ?? 0) + 1, d.name.length); return true; }
    return app.openIndexed(d.path, { line: d.line, col: (d.col ?? 0) + 1, len: d.name.length });
  }

  /** F12 / Ctrl+click: one definition jumps at once; several are listed to choose. */
  async function jump(tab, word) {
    if (!word) { const w = tab?.editor?.wordAtCursor(); word = w?.text; }
    if (!word) return app.notify('info', t('nav.noWord'));
    const defs = await definitionsOf(word, tab);
    if (!defs.length) return app.notify('warning', t('nav.notFound', { name: word }));
    const real = defs.filter((d) => d.kind !== 'prototype');
    if (real.length === 1 || defs.length === 1) return openDefinition(real[0] ?? defs[0]);
    const item = await app.openSuggest({
      placeholder: t('nav.choose', { name: word }), icon: 'jumpDefinition',
      items: (q) => defs.filter((d) => !q || `${d.path} ${d.signature}`.toLowerCase().includes(q.toLowerCase())).map((d, i) => ({ id: String(i), label: `${d.parent ? `${d.parent}::` : ''}${d.name}`, icon: kindIcon(d.kind), kbd: `${shortPath(d.path)}:${d.line}`, detail: d.signature })),
    });
    if (item) return openDefinition(defs[Number(item.id)]);
    return false;
  }

  async function references(tab, word) {
    if (!word) word = tab?.editor?.wordAtCursor()?.text;
    if (!word) return null;
    const r = await core('references', { name: word, limit: 5000 });
    const byFile = new Map();
    for (const x of r.items) { if (!byFile.has(x.path)) byFile.set(x.path, []); byFile.get(x.path).push(x); }
    return { title: t('results.references', { name: word, n: r.total.toLocaleString() }), word, total: r.total, files: [...byFile.entries()].map(([path, matches]) => ({ path, count: matches.length, matches: matches.map((m) => ({ line: m.line, col: m.col, len: m.len, text: m.text, definition: m.definition, in: m.in })) })) };
  }

  // ───────── the context window

  function scheduleContext(tab) {
    if (!app.settings().contextWindow || tab?.kind !== 'text') return;
    debounce('context', 380, () => updateContext(tab));
  }

  async function updateContext(tab, word = null) {
    const w = word ?? tab?.editor?.wordAtCursor()?.text;
    if (!w || (w === st.contextWord && !word)) return;
    st.contextWord = w;
    const defs = await definitionsOf(w, tab);
    if (!defs.length) return;
    const d = defs.find((x) => x.kind !== 'prototype') ?? defs[0];
    let snippet;
    if (d.local) {
      const from = d.line;
      const to = Math.min(d.endLine || d.line, d.line + 59);
      const lines = []; for (let n = from; n <= to; n += 1) lines.push(tab.editor.lineText(n));
      snippet = { path: d.path, lang: tab.doc.lang, line: from, endLine: to, text: lines.join('\n'), truncated: (d.endLine || d.line) > to };
    } else snippet = await core('snippet', { path: d.path, line: d.line, endLine: d.endLine || d.line, max: 60 }).catch(() => null);
    if (!snippet) return;
    const html = await highlightLines(snippet.text, snippet.lang ?? 'plaintext').catch(() => snippet.text.split('\n').map(h));
    st.context = { word: w, def: d, defs, snippet, html };
    app.changed('context');
  }

  return {
    refreshOutline, refreshColors, symbolAt, complete, hover, jump, references, definitionsOf, openDefinition,
    scheduleContext, updateContext, pushHistory, back, forward,
    get context() { return st.context; },
    get canBack() { return st.history.length > 0; },
    get canForward() { return st.future.length > 0; },
    clearContext() { st.context = null; st.contextWord = null; },
  };
}
