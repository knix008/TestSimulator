// The right panel: Source Insight's symbol window (the outline of the file, filtered, by position or by name, the
// caret's symbol marked), the relation window (callers, callees, references and the class tree of the symbol at
// the caret, expanded on demand), bookmarks of every open document, the clip window (snippets and templates) and
// the file's information. Pure rendering plus the clicks; the app supplies the data.
import { call as core } from '../core/core.js';
import { icon } from '../icons.js';
import { langIcon } from '../icons-lang.js';
import { encIcon } from '../icons-enc.js';
import { t } from '../i18n.js';
import { escapeHtml as h } from '../ui/dom.js';
import { kindIcon, kindLabel } from '../codeintel.js';
import { TEMPLATES_KEY, loadList, saveList } from '../domain/settings.js';

export const RIGHT_ICONS = { symbols: 'symbolWindow', relations: 'relationWindow', bookmarks: 'bookmark', clips: 'clips', info: 'docProperties' };
const fmtSize = (n) => (n == null ? '—' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const short = (p) => String(p ?? '').split('/').slice(-2).join('/');

/**
 * app: { activeTab(), docs, intel, settings(), updateSettings(p, o), rerender(), openIndexed(path, at), insertSnippet(snippet), openTool(kind, params),
 *        copyText(text), notify(kind, text), run(id), indexKey(tab) }
 */
export function createRight(app) {
  const st = { filter: '', sort: 'position', kinds: null, rel: { word: null, mode: 'callers', nodes: null, locked: false, loading: false }, stats: null, statsFor: null };

  // ───────── the symbol window

  function symbolsHtml(tab) {
    if (tab?.kind !== 'text') return empty('symbols.none');
    const list = tab.outline ?? [];
    const q = st.filter.trim().toLowerCase();
    let shown = list.filter((s) => !q || s.name.toLowerCase().includes(q) || (s.parent ?? '').toLowerCase().includes(q));
    if (st.kinds) shown = shown.filter((s) => st.kinds.has(s.kind));
    if (st.sort === 'name') shown = [...shown].sort((a, b) => a.name.localeCompare(b.name));
    const caret = tab.editor.cursor().line;
    const current = app.intel.symbolAt(tab, caret);
    const kinds = [...new Set(list.map((s) => s.kind))];
    const head = `<div class="panel-tools sym-tools">
      <input type="search" data-sym-filter value="${h(st.filter)}" placeholder="${h(t('symbols.filter'))}" aria-label="${h(t('symbols.filter'))}" spellcheck="false" />
      <button class="icon-button ${st.sort === 'name' ? 'active' : ''}" data-sym-sort title="${h(t(st.sort === 'name' ? 'symbols.byPosition' : 'symbols.byName'))}" aria-pressed="${st.sort === 'name'}">${icon(st.sort === 'name' ? 'symbolsByName' : 'symbolsByPosition')}</button>
      <button class="icon-button" data-sym-refresh title="${h(t('symbols.refresh'))}">${icon('refresh')}</button>
    </div>
    <div class="kind-chips">${kinds.map((k) => `<button class="kind-chip ${!st.kinds || st.kinds.has(k) ? 'on' : ''}" data-sym-kind="${h(k)}" title="${h(kindLabel(k))}">${icon(kindIcon(k))}<span>${h(kindLabel(k))}</span><b>${list.filter((s) => s.kind === k).length}</b></button>`).join('')}</div>`;
    if (!list.length) return `${head}${empty('symbols.empty')}`;
    const rows = shown.slice(0, 3000).map((s) => {
      const depth = st.sort === 'name' || q ? 0 : Math.min(8, s.depth ?? 0);
      const on = current && s.line === current.line && s.name === current.name;
      return `<div class="tree-row sym-row ${on ? 'active' : ''}" data-sym-line="${s.line}" data-sym-col="${s.col ?? 0}" data-sym-name="${h(s.name)}" data-sym-kindname="${h(s.kind)}" style="--depth:${depth}" title="${h(`${kindLabel(s.kind)} · ${s.signature}`)}">${icon(kindIcon(s.kind))}<span class="tree-name">${h(s.name)}</span>${st.sort === 'name' && s.parent ? `<span class="tree-ext">${h(s.parent)}</span>` : ''}<span class="tree-count">${s.line}</span></div>`;
    }).join('');
    return `${head}<div class="tree sym-tree">${rows}</div><div class="panel-foot muted">${h(t('symbols.count', { n: shown.length, total: list.length }))}</div>`;
  }

  // ───────── the relation window

  const REL_MODES = [['callers', 'callers'], ['callees', 'callees'], ['refs', 'references'], ['types', 'classTree']];

  async function loadRelation(word = null) {
    const tab = app.activeTab();
    const w = word ?? tab?.editor?.wordAtCursor()?.text;
    if (!w) return;
    st.rel = { ...st.rel, word: w, nodes: null, loading: true };
    app.rerender();
    try { st.rel.nodes = await childrenOf({ name: w }, st.rel.mode, true); } catch (error) { st.rel.error = String(error?.message ?? error); }
    st.rel.loading = false;
    app.rerender();
  }

  async function childrenOf(node, mode, top = false) {
    if (mode === 'callers') return (await core('callers', { name: node.name, limit: 200 })).map((c) => ({ name: c.name, kind: c.kind, path: c.path, line: c.callLine ?? c.line, parent: c.parent, children: null, open: false }));
    if (mode === 'callees') return (await core('callees', { name: node.name, path: top ? app.indexKey(app.activeTab()) : node.path, limit: 300 })).map((c) => ({ name: c.name, kind: c.definition?.kind ?? 'function', path: c.definition?.path, line: c.definition?.line, parent: c.definition?.parent, children: c.definition ? null : [], open: false, external: !c.definition }));
    if (mode === 'refs') {
      if (!top) return [];
      const r = await core('references', { name: node.name, limit: 2000 });
      return r.items.map((x) => ({ name: x.text.trim().slice(0, 160), kind: x.definition ? 'definition' : 'reference', path: x.path, line: x.line, col: x.col, parent: x.in, children: [], open: false, ref: true }));
    }
    // types: bases above, derived below, members
    if (!top) return [];
    const hi = await core('hierarchy', { name: node.name });
    const conv = (list, kind) => (list ?? []).map((n) => ({ name: n.name, kind, children: conv(n.children, kind), open: true, type: true }));
    const out = [];
    if (hi.bases?.length) out.push({ name: t('relations.bases'), kind: 'group', icon: 'relationsBases', children: conv(hi.bases, 'class'), open: true, group: true });
    if (hi.derived?.length) out.push({ name: t('relations.derived'), kind: 'group', icon: 'relationsDerived', children: conv(hi.derived, 'class'), open: true, group: true });
    if (hi.members?.length) out.push({ name: t('relations.members', { n: hi.members.length }), kind: 'group', icon: 'relationsMembers', children: hi.members.map((m) => ({ name: m.name, kind: m.kind, path: m.path, line: m.line, children: [], open: false })), open: true, group: true });
    return out;
  }

  let nodeSeq = 0;
  const nodeIndex = new Map();
  function nodeRows(nodes, depth) {
    return (nodes ?? []).map((n) => {
      const id = `n${(nodeSeq += 1)}`;
      nodeIndex.set(id, n);
      const expandable = !n.ref && !n.external && (n.children == null || n.children.length);
      const twisty = expandable ? icon(n.open ? 'chevronDown' : 'chevronRight') : '';
      const glyph = n.group ? n.icon ?? 'layers' : n.ref ? (n.kind === 'definition' ? 'jumpDefinition' : 'references') : kindIcon(n.kind);
      const where = n.path ? `${short(n.path)}${n.line ? `:${n.line}` : ''}` : n.external ? t('relations.external') : '';
      return `<div class="tree-row rel-row ${n.group ? 'rel-group' : ''} ${n.external ? 'muted' : ''}" data-rel="${id}" style="--depth:${depth}" title="${h([n.parent, where].filter(Boolean).join(' · '))}"><span class="tree-twisty" data-rel-toggle="${id}">${twisty}</span>${icon(glyph)}<span class="tree-name">${h(n.name)}</span><span class="tree-ext">${h(where)}</span></div>${n.open && n.children?.length ? nodeRows(n.children, depth + 1) : ''}`;
    }).join('');
  }

  function relationsHtml(tab) {
    nodeIndex.clear();
    const r = st.rel;
    const modes = `<span class="segmented rel-modes">${REL_MODES.map(([id, glyph]) => `<button class="segment ${r.mode === id ? 'active' : ''}" data-rel-mode="${id}" title="${h(t(`relations.${id}`))}">${icon(glyph)}<span>${h(t(`relations.${id}Short`))}</span></button>`).join('')}</span>`;
    const head = `<div class="panel-tools rel-tools">${modes}<span class="grow"></span>
      <button class="icon-button ${r.locked ? 'active' : ''}" data-rel-lock title="${h(t('relations.lock'))}" aria-pressed="${r.locked}">${icon(r.locked ? 'relationsLocked' : 'relationsUnlocked')}</button>
      <button class="icon-button" data-rel-refresh title="${h(t('relations.refresh'))}">${icon('refresh')}</button></div>
      <div class="rel-subject">${r.word ? `${icon('relationWindow')}<b>${h(r.word)}</b>` : `<span class="muted">${h(t('relations.hint'))}</span>`}</div>`;
    if (tab?.kind !== 'text' && !r.word) return `${head}${empty('relations.none')}`;
    if (r.loading) return `${head}<div class="panel-hint">${icon('hourglass')}<span>${h(t('relations.loading'))}</span></div>`;
    if (r.error) return `${head}<div class="panel-hint warn">${icon('warning')}<span>${h(r.error)}</span></div>`;
    if (!r.nodes) return head;
    if (!r.nodes.length) return `${head}${empty(`relations.empty.${r.mode}`)}`;
    return `${head}<div class="tree rel-tree">${nodeRows(r.nodes, 0)}</div>`;
  }

  /** The caret moved: the relation window follows the symbol (unless locked). */
  function caretMoved(tab) {
    if (st.rel.locked || app.settings().rightTab !== 'relations' || !app.settings().showRightPanel) return;
    const w = tab?.editor?.wordAtCursor()?.text;
    if (w && w !== st.rel.word) { clearTimeout(st.relTimer); st.relTimer = setTimeout(() => loadRelation(w), 450); }
  }

  // ───────── bookmarks, clips, info

  function bookmarksHtml() {
    const rows = [];
    for (const tab of app.docs.tabs.filter((x) => x.kind === 'text')) {
      const lines = tab.editor.bookmarks();
      if (!lines.length) continue;
      rows.push(`<div class="tree-row tree-folder bm-file" style="--depth:0">${icon('file')}<span class="tree-name">${h(tab.doc.name)}</span><span class="tree-count">${lines.length}</span></div>`);
      for (const line of lines) rows.push(`<div class="tree-row bm-row" data-bm-tab="${tab.id}" data-bm-line="${line}" style="--depth:1" title="${h(tab.editor.lineText(line))}">${icon('bookmark')}<span class="tree-count">${line}</span><span class="tree-name code">${h(tab.editor.lineText(line).trim().slice(0, 120))}</span></div>`);
    }
    const tools = `<div class="panel-tools"><button class="button small" data-command="bookmarkToggle" title="${h(t('bookmark.toggle'))}">${icon('bookmarkAdd')}<span>${h(t('bookmark.toggle'))}</span></button><button class="button small" data-command="bookmarksClear" title="${h(t('bookmark.clear'))}">${icon('bookmarkClear')}<span>${h(t('bookmark.clear'))}</span></button></div>`;
    return `${tools}${rows.length ? `<div class="tree bm-tree">${rows.join('')}</div>` : empty('bookmark.empty')}`;
  }

  const snippets = () => loadList(TEMPLATES_KEY);
  function clipsHtml() {
    const list = snippets();
    const tools = `<div class="panel-tools"><button class="button small" data-clip-add title="${h(t('clips.addSelection'))}">${icon('clipsPanelAdd')}<span>${h(t('clips.addSelection'))}</span></button><button class="button small" data-command="snippets" title="${h(t('tool.snippets'))}">${icon('clips')}<span>${h(t('clips.manage'))}</span></button></div>`;
    if (!list.length) return `${tools}${empty('clips.empty')}`;
    return `${tools}<div class="clip-list">${list.map((c) => `<div class="clip-row" data-clip="${h(c.id)}" title="${h(c.text.slice(0, 400))}"><div class="clip-head">${icon('clips')}<b>${h(c.name)}</b>${c.trigger ? `<kbd>${h(c.trigger)}</kbd>` : ''}<span class="grow"></span><button class="icon-button" data-clip-insert="${h(c.id)}" title="${h(t('clips.insert'))}">${icon('insert')}</button><button class="icon-button" data-clip-delete="${h(c.id)}" title="${h(t('clips.delete'))}">${icon('trash')}</button></div><pre class="clip-preview">${h(c.text.split('\n').slice(0, 3).join('\n'))}</pre></div>`).join('')}</div>`;
  }

  function infoHtml(tab) {
    if (!tab) return empty('info.noDoc');
    const d = tab.doc;
    const rows = [[t('info.name'), d.name, 'infoName'], [t('info.path'), d.path ?? (d.webFile ? t('info.webFile') : t('info.notSaved')), 'infoPath']];
    if (tab.kind === 'text') {
      const c = tab.editor.cursor();
      rows.push([t('info.language'), app.languageName(d.lang), langIcon(d.lang)], [t('info.encoding'), `${d.encoding}${d.bom ? ' + BOM' : ''}`, encIcon(d.encoding)], [t('info.eol'), d.eol.toUpperCase(), 'eol'],
        [t('info.lines'), c.lines.toLocaleString(), 'infoLines'], [t('info.chars'), c.length.toLocaleString(), 'infoChars'], [t('info.size'), fmtSize(d.size), 'infoSize'],
        [t('info.symbols'), String(tab.outline?.length ?? 0), 'infoSymbols'], [t('info.modified'), t(d.modified ? 'opts.yes' : 'opts.no'), 'infoModified'], [t('info.readonly'), t(d.readonly ? 'opts.yes' : 'opts.no'), 'lock'],
        [t('info.inProject'), t(app.projects.inProject(app.indexKey(tab)) ? 'opts.yes' : 'opts.no'), 'infoInProject']);
      if (d.mtime) rows.push([t('info.mtime'), new Date(d.mtime).toLocaleString(), 'infoMtime']);
      if (st.stats && st.statsFor === tab.id) rows.push([t('stats.words'), st.stats.words.toLocaleString(), 'infoWords'], [t('stats.blankLines'), st.stats.blankLines.toLocaleString(), 'infoBlankLines'], [t('stats.longest'), st.stats.longestLine.toLocaleString(), 'infoLongest']);
    } else rows.push([t('info.size'), fmtSize(d.bytes?.length ?? d.size), 'infoSize']);
    return `<table class="info-table side-info">${rows.map(([k, v, g]) => `<tr><th>${icon(g)}<span>${h(k)}</span></th><td title="${h(String(v))}">${h(String(v))}</td></tr>`).join('')}</table>
      <div class="panel-tools"><button class="button small" data-info-stats title="${h(t('tool.stats'))}">${icon('wordCount')}<span>${h(t('info.countWords'))}</span></button><button class="button small" data-command="hash" title="${h(t('tool.hash'))}">${icon('hash')}<span>${h(t('tool.hash'))}</span></button><button class="button small" data-command="copyPath" title="${h(t('file.copyPath'))}">${icon('copyPath')}<span>${h(t('file.copyPath'))}</span></button></div>`;
  }

  const empty = (key) => `<div class="panel-hint">${icon('info')}<span>${h(t(key))}</span></div>`;

  function html(id) {
    const tab = app.activeTab();
    if (id === 'symbols') return symbolsHtml(tab);
    if (id === 'relations') return relationsHtml(tab);
    if (id === 'bookmarks') return bookmarksHtml();
    if (id === 'clips') return clipsHtml();
    return infoHtml(tab);
  }

  async function click(target) {
    const tab = app.activeTab();
    const sym = target.closest('[data-sym-line]');
    if (sym && tab?.kind === 'text') { app.intel.pushHistory(); tab.editor.gotoLine(Number(sym.dataset.symLine), Number(sym.dataset.symCol) + 1, sym.dataset.symName.length); return true; }
    if (target.closest('[data-sym-sort]')) { st.sort = st.sort === 'name' ? 'position' : 'name'; app.rerender(); return true; }
    if (target.closest('[data-sym-refresh]')) { app.intel.refreshOutline(tab, { now: true }); return true; }
    const kind = target.closest('[data-sym-kind]');
    if (kind) {
      const all = [...new Set((tab?.outline ?? []).map((s) => s.kind))];
      const k = kind.dataset.symKind;
      const set = st.kinds ? new Set(st.kinds) : new Set(all);
      if (set.has(k)) set.delete(k); else set.add(k);
      st.kinds = set.size === all.length ? null : set;
      app.rerender();
      return true;
    }
    const mode = target.closest('[data-rel-mode]');
    if (mode) { st.rel.mode = mode.dataset.relMode; loadRelation(st.rel.word); return true; }
    if (target.closest('[data-rel-lock]')) { st.rel.locked = !st.rel.locked; app.rerender(); return true; }
    if (target.closest('[data-rel-refresh]')) { loadRelation(st.rel.locked ? st.rel.word : null); return true; }
    const rel = target.closest('[data-rel]');
    if (rel) {
      const n = nodeIndex.get(rel.dataset.rel);
      if (!n) return true;
      const toggle = target.closest('[data-rel-toggle]');
      if ((toggle || n.group || n.type) && !n.ref && !n.external) {
        n.open = !n.open;
        if (n.open && n.children == null) { n.children = await childrenOf(n, st.rel.mode).catch(() => []); }
        app.rerender();
        return true;
      }
      if (n.path) await app.openIndexed(n.path, { line: n.line, col: (n.col ?? 0) + 1 });
      else if (n.type) loadRelation(n.name);
      return true;
    }
    const bm = target.closest('[data-bm-line]');
    if (bm) { const tb = app.docs.tabs.find((x) => x.id === bm.dataset.bmTab); if (tb) { app.docs.activate(tb.id); tb.editor.gotoLine(Number(bm.dataset.bmLine)); } return true; }
    if (target.closest('[data-clip-add]')) {
      const text = tab?.editor?.selectedText();
      if (!text) { app.notify('warning', t('clips.noSelection')); return true; }
      app.openTool('snippets', { add: text, lang: tab.doc.lang });
      return true;
    }
    const ins = target.closest('[data-clip-insert]');
    if (ins) { const c = snippets().find((x) => x.id === ins.dataset.clipInsert); if (c) app.insertSnippet(c); return true; }
    const del = target.closest('[data-clip-delete]');
    if (del) { saveList(TEMPLATES_KEY, snippets().filter((x) => x.id !== del.dataset.clipDelete)); app.rerender(); return true; }
    if (target.closest('[data-info-stats]') && tab?.kind === 'text') { st.stats = await core('textStats', { text: tab.editor.text() }); st.statsFor = tab.id; app.rerender(); return true; }
    return false;
  }

  function dblclick(target) {
    const clip = target.closest('[data-clip]');
    if (clip) { const c = snippets().find((x) => x.id === clip.dataset.clip); if (c) app.insertSnippet(c); return true; }
    return false;
  }

  function input(target) {
    if ('symFilter' in target.dataset) { st.filter = target.value; clearTimeout(st.filterTimer); st.filterTimer = setTimeout(() => app.rerender({ keepFocus: true }), 120); return true; }
    return false;
  }

  /** The context menu of a symbol row: jump, references, callers, callees, copy. */
  function menu(target) {
    const row = target.closest('[data-sym-name]') ?? target.closest('[data-rel]');
    if (!row) return null;
    const name = row.dataset.symName ?? nodeIndex.get(row.dataset.rel)?.name;
    if (!name) return null;
    const handlers = {
      'custom:symJump': () => app.intel.jump(app.activeTab(), name),
      'custom:symRefs': () => app.showReferences(name),
      'custom:symCallers': () => { st.rel.mode = 'callers'; st.rel.locked = true; app.showRightTab('relations'); loadRelation(name); },
      'custom:symCallees': () => { st.rel.mode = 'callees'; st.rel.locked = true; app.showRightTab('relations'); loadRelation(name); },
      'custom:symTypes': () => { st.rel.mode = 'types'; st.rel.locked = true; app.showRightTab('relations'); loadRelation(name); },
      'custom:symRename': () => app.openTool('rename', { name }),
      'custom:symCopy': () => app.copyText(name),
    };
    return {
      items: [
        { id: 'custom:symJump', label: t('nav.jumpDefinition'), icon: 'jumpDefinition' }, { id: 'custom:symRefs', label: t('nav.references'), icon: 'references' },
        { separator: true }, { id: 'custom:symCallers', label: t('relations.callers'), icon: 'callers' }, { id: 'custom:symCallees', label: t('relations.callees'), icon: 'callees' }, { id: 'custom:symTypes', label: t('relations.types'), icon: 'classTree' },
        { separator: true }, { id: 'custom:symRename', label: t('tool.rename'), icon: 'rename' }, { id: 'custom:symCopy', label: t('symbols.copyName'), icon: 'symbolsCopyName' },
      ],
      handlers, header: { icon: 'symbolWindow', title: name },
    };
  }

  return { html, click, dblclick, input, menu, caretMoved, loadRelation, get relation() { return st.rel; }, setRelationMode: (m) => { st.rel.mode = m; } };
}
