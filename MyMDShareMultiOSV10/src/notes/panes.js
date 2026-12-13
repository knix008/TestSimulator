// The side panels. Left: files, search, bookmarks, tags. Right: backlinks, outgoing links, outline,
// properties, local graph. Each panel is a list drawn from the vault index; a click opens what it
// points to, the right button gives its menu, files can be dragged (to folders, into notes, to canvases).
import { escapeHtml } from '../domain/markdown.js';
import { basename, dirname, extname, isCanvas, isImage, isNote, isAudio, isVideo, isPdf, stem, join } from '../domain/paths.js';
import { searchFiles, SORTS, parseQuery, queryTerms } from '../domain/search.js';
import { PROPERTY_TYPES, guessType, setFrontmatter, splitFrontmatter } from '../domain/frontmatter.js';
import { propertyIcon } from './noteview.js';
import { GraphView } from './graphview.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const LEFT_PANES = [['files', 'files', 'fileExplorer'], ['search', 'searchPane', 'search'], ['bookmarks', 'bookmark', 'bookmarks'], ['tags', 'tagPane', 'tags']];
export const BOTTOM_PANES = [['tasks', 'tasks', null], ['unresolved', 'unresolved', null], ['log', 'history', null]];
export const RIGHT_PANES = [['backlinks', 'backlinks', 'backlinks'], ['outgoing', 'outgoing', 'outgoing'], ['outline', 'outline', 'outline'], ['properties', 'properties', 'properties'], ['localgraph', 'graphLocal', 'graph']];

const fileIcon = (path) => (isNote(path) ? 'note' : isCanvas(path) ? 'canvas' : isImage(path) ? 'imageNote' : isAudio(path) ? 'audioFile' : isVideo(path) ? 'videoFile' : isPdf(path) ? 'pdfExport' : 'attach');
const fileLabel = (path) => (isNote(path) ? stem(path) : basename(path));
const button = (attrs, glyph, key, extra = '') => `<button class="icon-button ${extra}" ${attrs} title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;

/** Marks the parts of `text` that match the search terms. */
function marked(text, terms, matchCase = false) {
  const words = terms.filter((w) => w && w.length > 0);
  if (!words.length) return escapeHtml(text);
  let re;
  try { re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), matchCase ? 'g' : 'gi'); } catch { return escapeHtml(text); }
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) { out += escapeHtml(text.slice(last, m.index)) + `<mark>${escapeHtml(m[0])}</mark>`; last = m.index + m[0].length; }
  return out + escapeHtml(text.slice(last));
}

export class Panes {
  constructor(app) {
    this.app = app;
    this.searchQuery = '';
    this.searchSort = 'name';
    this.searchCollapsed = new Set();
    this.searchTimer = 0;
    this.backlinkFilter = '';
    this.outlineFilter = '';
    this.collapsed = { backlinks: new Set(), unlinked: true };
    this.tagSort = 'name';
    this.localGraph = null;
    this.selected = new Set();
    this.renaming = null;
    this.taskFilter = '';
    this.tasksCollapsed = new Set();
    this.taskFiles = [];
  }

  get session() { return this.app.session; }
  settings() { return this.app.settings(); }
  expanded() { const app = this.session?.config.app; if (app && !Array.isArray(app.expanded)) app.expanded = []; return new Set(app?.expanded ?? []); }
  setExpanded(set) { if (!this.session) return; this.session.config.app.expanded = [...set]; this.app.saveVaultState(); }

  // ───────────────────────── panel frames

  /** The tab buttons of a side panel and its body. */
  frameHtml(side, current, bodyHtml) {
    const list = (side === 'left' ? LEFT_PANES : side === 'bottom' ? BOTTOM_PANES : RIGHT_PANES).filter(([, , plugin]) => !plugin || this.settings().plugins[plugin] !== false);
    const tabs = list.map(([id, glyph]) => `<button class="pane-tab${id === current ? ' active' : ''}" data-pane-tab="${side}:${id}" role="tab" aria-selected="${id === current}" title="${escapeHtml(t(`pane.${id}`))}">${icon(glyph)}</button>`).join('');
    const fold = { left: 'leftPanel', right: 'rightPanel', bottom: 'bottomPanel' }[side];
    const foldTip = t({ left: 'panel.collapseLeft', right: 'panel.collapseRight', bottom: 'panel.collapseBottom' }[side]);
    return `<div class="panel-header pane-header"><div class="pane-tabs" role="tablist">${tabs}</div><span class="grow"></span>
      <button class="icon-button panel-fold" data-command="${fold}" title="${escapeHtml(foldTip)}" aria-label="${escapeHtml(foldTip)}">${icon({ left: 'panelLeft', right: 'panelRight', bottom: 'panelBottom' }[side])}</button></div>
      <div class="pane-title">${icon(list.find(([id]) => id === current)?.[1] ?? 'files')}<span>${escapeHtml(t(`pane.${current}`))}</span><span class="grow"></span><span class="pane-tools">${this.toolsHtml(current)}</span></div>
      <div class="pane-body" data-pane-body="${current}">${bodyHtml}</div>`;
  }

  toolsHtml(id) {
    switch (id) {
      case 'files': return button('data-command="newNote"', 'noteNew', 'action.newNote') + button('data-command="newFolder"', 'folderNew', 'action.newFolder') + button('data-command="newCanvas"', 'canvasNew', 'action.newCanvas')
        + button('data-pane-act="sortFiles"', 'sortAZ', 'files.sort') + button('data-pane-act="collapseFiles"', 'collapseAll', 'files.collapseAll') + button('data-command="revealActive"', 'reveal', 'action.revealActive');
      case 'search': return button('data-pane-act="searchCollapse"', 'collapseAll', 'search.collapseAll') + button('data-pane-act="searchCopy"', 'copy', 'search.copyResults');
      case 'bookmarks': return button('data-command="bookmarkActive"', 'bookmarkAdd', 'action.bookmarkActive');
      case 'tags': return button('data-pane-act="tagSort"', 'sortAZ', 'tags.sort');
      case 'outline': return button('data-pane-act="outlineCollapse"', 'collapseAll', 'outline.collapseAll');
      case 'localgraph': return button('data-pane-act="graphSettings"', 'gear', 'graph.settings');
      case 'tasks': return button(`data-pane-act="tasksDone" aria-pressed="${this.settings().showDoneTasks}"`, 'checklist', 'tasks.showDone', this.settings().showDoneTasks ? 'active' : '') + button('data-pane-act="tasksCollapse"', 'collapseAll', 'tasks.collapseAll');
      case 'log': return button('data-pane-act="logCopy"', 'copy', 'log.copy') + button('data-pane-act="logClear"', 'trash', 'log.clear');
      default: return '';
    }
  }

  render(side, panel, current) {
    if (!this.session) { panel.innerHTML = this.frameHtml(side, current, `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('pane.noVault'))}</span></p>`); return; }
    const keepScroll = panel.querySelector('.pane-body')?.scrollTop ?? 0;
    const focusSearch = document.activeElement?.matches?.('[data-search-input]');
    const caret = focusSearch ? document.activeElement.selectionStart : 0;
    if (current === 'localgraph') { this.renderLocalGraph(side, panel); return; }
    const body = {
      files: () => this.filesHtml(), search: () => this.searchHtml(), bookmarks: () => this.bookmarksHtml(), tags: () => this.tagsHtml(),
      backlinks: () => this.backlinksHtml(), outgoing: () => this.outgoingHtml(), outline: () => this.outlineHtml(), properties: () => this.propertiesHtml(),
      tasks: () => this.tasksHtml(), unresolved: () => this.unresolvedHtml(), log: () => this.logHtml(),
    }[current]?.() ?? '';
    if (this.localGraph && side === this.localGraphSide) { this.localGraph.destroy(); this.localGraph = null; }
    panel.innerHTML = this.frameHtml(side, current, body);
    const scroller = panel.querySelector('.pane-body');
    if (scroller) scroller.scrollTop = keepScroll;
    if (focusSearch) { const input = panel.querySelector('[data-search-input]'); input?.focus(); input?.setSelectionRange(caret, caret); }
    if (this.renaming) { const input = panel.querySelector('[data-rename-input]'); if (input) { input.focus(); const dot = input.value.lastIndexOf('.'); input.setSelectionRange(0, dot > 0 && !this.session.index.isFolder(this.renaming) ? dot : input.value.length); } }
  }

  // ───────────────────────── bottom panel: tasks, unresolved links, log

  /** Every `- [ ]` task in the vault, grouped by note; a tick box changes the note itself. */
  tasksHtml() {
    const index = this.session.index;
    const showDone = this.settings().showDoneTasks;
    const filter = this.taskFilter.trim().toLowerCase();
    let open = 0;
    let done = 0;
    const groups = [];
    for (const [path, meta] of [...index.meta].sort(([a], [b]) => a.localeCompare(b))) {
      if (path.split('/').some((p) => p.startsWith('.'))) continue;
      const tasks = (meta.tasks ?? []).filter((task) => {
        if (task.done) done++; else open++;
        return (showDone || !task.done) && (!filter || task.text.toLowerCase().includes(filter) || path.toLowerCase().includes(filter));
      });
      if (tasks.length) groups.push([path, tasks]);
    }
    this.taskFiles = groups.map(([path]) => path);
    const search = `<label class="search-box">${icon('search')}<input type="search" data-task-filter value="${escapeHtml(this.taskFilter)}" placeholder="${escapeHtml(t('tasks.filter'))}" aria-label="${escapeHtml(t('tasks.filter'))}"></label>`;
    const summary = `<div class="search-summary">${escapeHtml(t('tasks.summary', { open, done }))}</div>`;
    if (!groups.length) return `${search}${summary}<p class="panel-hint small">${escapeHtml(t(open + done ? 'tasks.allDone' : 'tasks.none'))}</p>`;
    const rows = groups.map(([path, tasks]) => {
      const collapsed = this.tasksCollapsed.has(path);
      const items = collapsed ? '' : tasks.map((task) => `<div class="task-row${task.done ? ' done' : ''}" style="--depth:${Math.min(4, Math.floor(task.indent / 2))}"><button class="task-box" data-task-toggle="${escapeHtml(JSON.stringify([path, task.line]))}" role="checkbox" aria-checked="${task.done}" title="${escapeHtml(t('tasks.toggleTip'))}">${task.done ? icon('check') : ''}</button><span class="task-text" data-open="${escapeHtml(path)}" data-line="${task.line}">${escapeHtml(task.text.trim() || ' ')}</span></div>`).join('');
      return `<div class="search-file"><div class="search-file-head" data-task-group="${escapeHtml(path)}">${icon(collapsed ? 'caretRight' : 'caretDown', 'icon tiny')}${icon('note')}<span class="search-file-name" data-open="${escapeHtml(path)}">${escapeHtml(fileLabel(path))}</span><span class="count">${tasks.filter((x) => !x.done).length}</span></div>${items}</div>`;
    }).join('');
    return `${search}${summary}<div class="search-results">${rows}</div>`;
  }

  /** Links whose note does not exist yet; a click makes it, the sources open where the link is. */
  unresolvedHtml() {
    const list = this.session.index.unresolved();
    if (!list.length) return `<p class="panel-hint small">${escapeHtml(t('unresolved.none'))}</p>`;
    const rows = list.map((u) => `<div class="search-file"><div class="search-file-head" data-create-link="${escapeHtml(u.target)}" title="${escapeHtml(t('unresolved.createTip'))}">${icon('unresolved')}<span class="search-file-name">${escapeHtml(u.target)}</span><span class="count">${u.sources.length}</span></div>
      ${u.sources.map((source) => `<div class="nav-row" data-open="${escapeHtml(source)}" title="${escapeHtml(source)}" style="--depth:1">${icon('note')}<span class="nav-name">${escapeHtml(fileLabel(source))}</span></div>`).join('')}</div>`).join('');
    return `<div class="search-summary">${escapeHtml(t('unresolved.summary', { n: list.length }))}</div><div class="search-results">${rows}</div>`;
  }

  /** What the app reported in this session: saves, errors, exports — newest first. */
  logHtml() {
    const log = this.app.log?.() ?? [];
    if (!log.length) return `<p class="panel-hint small">${escapeHtml(t('log.none'))}</p>`;
    const glyph = { error: 'error', success: 'check', warn: 'warning' };
    return `<div class="log-list">${[...log].reverse().map((e) => `<div class="log-row ${escapeHtml(e.kind ?? '')}">${icon(glyph[e.kind] ?? 'info')}<span class="log-time">${escapeHtml(new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</span><span class="log-text" title="${escapeHtml(e.text)}">${escapeHtml(e.text)}</span></div>`).join('')}</div>`;
  }

  // ───────────────────────── files

  filesHtml() {
    const session = this.session;
    const s = this.settings();
    const expanded = this.expanded();
    const active = this.app.activePath();
    const sort = session.config.app.fileSort ?? 'name';
    const children = new Map();
    for (const [path, entry] of session.index.files) {
      if (path.startsWith('.') || path.split('/').some((p) => p.startsWith('.'))) continue;
      if (!entry.dir && !s.showAllFiles && !isNote(path) && !isCanvas(path)) continue;
      if (s.excludedFiles?.some((x) => path === x || path.startsWith(`${x}/`))) continue;
      const parent = dirname(path);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(entry);
    }
    const order = (a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;
      if (sort === 'name-desc') return b.path.localeCompare(a.path, undefined, { numeric: true });
      if (sort === 'modified' && !a.dir) return (b.mtime ?? 0) - (a.mtime ?? 0);
      if (sort === 'modified-old' && !a.dir) return (a.mtime ?? 0) - (b.mtime ?? 0);
      if (sort === 'created' && !a.dir) return (b.ctime ?? 0) - (a.ctime ?? 0);
      if (sort === 'created-old' && !a.dir) return (a.ctime ?? 0) - (b.ctime ?? 0);
      return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });
    };
    const rows = [];
    const walk = (folder, depth) => {
      for (const entry of (children.get(folder) ?? []).sort(order)) {
        const open = expanded.has(entry.path);
        const name = entry.dir ? basename(entry.path) : fileLabel(entry.path);
        const ext = !entry.dir && !isNote(entry.path) ? `<span class="nav-ext">${escapeHtml(extname(entry.path).toUpperCase())}</span>` : '';
        const renaming = this.renaming === entry.path;
        const label = renaming ? `<input class="nav-rename" data-rename-input value="${escapeHtml(entry.dir || !isNote(entry.path) ? basename(entry.path) : stem(entry.path))}" aria-label="${escapeHtml(t('files.rename'))}">` : `<span class="nav-name">${escapeHtml(name)}</span>${ext}`;
        const chevron = entry.dir ? icon(open ? 'caretDown' : 'caretRight', 'icon tiny nav-caret') : '<span class="nav-caret-space"></span>';
        rows.push(`<div class="nav-row${entry.dir ? ' folder' : ''}${entry.path === active ? ' is-active' : ''}${this.selected.has(entry.path) ? ' is-selected' : ''}" style="--depth:${depth}" data-nav="${escapeHtml(entry.path)}" ${entry.dir ? 'data-folder' : ''} draggable="${renaming ? 'false' : 'true'}" tabindex="-1" title="${escapeHtml(entry.path)}">${chevron}${icon(entry.dir ? (open ? 'folderOpen' : 'folder') : fileIcon(entry.path))}${label}</div>`);
        if (entry.dir && open) walk(entry.path, depth + 1);
      }
    };
    walk('', 0);
    const count = session.index.notes.length;
    return `<div class="nav-tree" data-nav-root role="tree" data-nav-folder-drop="">${rows.join('') || `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('files.empty'))}</span></p>`}</div>
      <div class="pane-foot">${icon('vault')}<span class="pane-foot-name" title="${escapeHtml(session.name)}">${escapeHtml(session.name)}</span><span class="muted">${escapeHtml(t('files.count', { count }))}</span>
      <button class="icon-button" data-command="manageVaults" title="${escapeHtml(t('action.manageVaults'))}">${icon('vaultSwitch')}</button></div>`;
  }

  revealPath(path) {
    const expanded = this.expanded();
    let dir = dirname(path);
    while (dir) { expanded.add(dir); dir = dirname(dir); }
    this.setExpanded(expanded);
  }

  // ───────────────────────── search

  searchHtml() {
    const sortOptions = SORTS.map((s) => `<option value="${s}" ${s === this.searchSort ? 'selected' : ''}>${escapeHtml(t(`search.sort.${s}`))}</option>`).join('');
    const head = `<div class="search-head"><label class="search-box">${icon('search')}<input type="search" data-search-input value="${escapeHtml(this.searchQuery)}" placeholder="${escapeHtml(t('search.placeholder'))}" aria-label="${escapeHtml(t('search.placeholder'))}" spellcheck="false"></label>
      <div class="search-options"><select data-search-sort data-icon="sortAZ" title="${escapeHtml(t('search.sortBy'))}" aria-label="${escapeHtml(t('search.sortBy'))}">${sortOptions}</select>
      ${button('data-pane-act="searchHelp"', 'question', 'search.help')}${this.searchQuery ? button('data-pane-act="bookmarkSearch"', 'bookmarkAdd', 'search.bookmark') : ''}</div></div>`;
    if (!this.searchQuery.trim()) return `${head}<div class="search-tips">${escapeHtml(t('search.tips'))}<ul>${['file:', 'path:', 'tag:', 'line:', 'section:', 'task-todo:', '[property:value]', '"phrase"', '-word', '/regex/'].map((op) => `<li><button class="link-button" data-search-op="${escapeHtml(op)}">${escapeHtml(op)}</button><span>${escapeHtml(t(`search.op.${op.replace(/[^a-z-]/g, '') || 'phrase'}`))}</span></li>`).join('')}</ul></div>`;
    let results;
    let terms = [];
    try {
      const session = this.session;
      const files = session.index.allFiles.filter((p) => isNote(p) || isCanvas(p) || !this.searchQuery.includes('content:')).map((p) => ({ path: p, text: session.index.texts.get(p) ?? '', meta: session.index.meta.get(p), ...session.index.files.get(p) }));
      results = searchFiles(this.searchQuery, files, { sort: this.searchSort, limit: 3000 });
      terms = queryTerms(parseQuery(this.searchQuery).tree).filter((x) => typeof x === 'string');
    } catch (error) {
      return `${head}<p class="panel-hint error">${icon('error')}<span>${escapeHtml(String(error?.message ?? error))}</span></p>`;
    }
    this.lastResults = results;
    const total = results.reduce((n, r) => n + Math.max(1, r.matches.length), 0);
    const list = results.map((r) => {
      const lines = (this.session.index.texts.get(r.path) ?? '').split('\n');
      const collapsed = this.searchCollapsed.has(r.path);
      const once = r.matches.filter((m, k) => r.matches.findIndex((x) => x.line === m.line) === k);
      const hits = collapsed ? '' : once.slice(0, 30).map((m) => `<div class="search-hit" data-open="${escapeHtml(r.path)}" data-line="${m.line}">${marked((lines[m.line] ?? '').trim().slice(0, 240), terms)}</div>`).join('');
      return `<div class="search-file"><div class="search-file-head" data-search-toggle="${escapeHtml(r.path)}">${icon(collapsed ? 'caretRight' : 'caretDown', 'icon tiny')}${icon(fileIcon(r.path))}<span class="search-file-name" data-open="${escapeHtml(r.path)}">${escapeHtml(fileLabel(r.path))}</span><span class="count">${r.matches.length || ''}</span></div>${hits}</div>`;
    }).join('');
    return `${head}<div class="search-summary">${escapeHtml(t('search.summary', { files: results.length, matches: total }))}</div><div class="search-results">${list || `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('search.none'))}</span></p>`}</div>`;
  }

  // ───────────────────────── bookmarks

  bookmarksHtml() {
    const items = this.session.config.bookmarks;
    if (!items.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('bookmarks.empty'))}</span></p>`;
    return `<div class="bookmark-list">${items.map((b, i) => {
      const glyph = b.type === 'search' ? 'searchPane' : b.type === 'folder' ? 'folder' : b.type === 'graph' ? 'graph' : b.sub ? 'heading' : fileIcon(b.path ?? '');
      const label = b.title || (b.type === 'search' ? b.query : b.type === 'graph' ? t('graph.title') : `${fileLabel(b.path ?? '')}${b.sub ? ` › ${b.sub}` : ''}`);
      const missing = b.path && !this.session.exists(b.path);
      return `<div class="bookmark-row${missing ? ' is-missing' : ''}" data-bookmark="${i}" draggable="true" title="${escapeHtml(b.path ?? b.query ?? '')}">${icon(glyph)}<span class="nav-name">${escapeHtml(label)}</span>
        <button class="icon-button" data-bookmark-remove="${i}" title="${escapeHtml(t('bookmarks.remove'))}">${icon('close', 'icon tiny')}</button></div>`;
    }).join('')}</div>`;
  }

  // ───────────────────────── tags

  tagsHtml() {
    const counts = this.session.index.tagCounts();
    if (!counts.size) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('tags.empty'))}</span></p>`;
    const expanded = this.expanded();
    const tags = [...counts.keys()];
    const top = tags.filter((tag) => !tag.includes('/'));
    const childrenOf = (tag) => tags.filter((x) => x.startsWith(`${tag}/`) && !x.slice(tag.length + 1).includes('/'));
    const order = (a, b) => (this.tagSort === 'count' ? counts.get(b) - counts.get(a) : 0) || a.localeCompare(b);
    const rows = [];
    const walk = (list, depth) => {
      for (const tag of [...list].sort(order)) {
        const kids = childrenOf(tag);
        const open = expanded.has(`#${tag}`);
        rows.push(`<div class="nav-row tag-row" style="--depth:${depth}" data-tag-row="${escapeHtml(tag)}" title="#${escapeHtml(tag)}">${kids.length ? `<span data-tag-toggle="${escapeHtml(tag)}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny nav-caret')}</span>` : '<span class="nav-caret-space"></span>'}${icon('tagPane')}<span class="nav-name">${escapeHtml(tag.split('/').pop())}</span><span class="count">${counts.get(tag)}</span></div>`);
        if (kids.length && open) walk(kids, depth + 1);
      }
    };
    walk(top, 0);
    return `<div class="nav-tree">${rows.join('')}</div>`;
  }

  // ───────────────────────── backlinks, outgoing links

  backlinksHtml() {
    const path = this.app.activePath();
    if (!path || !isNote(path) && !isCanvas(path) && !this.session.exists(path)) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('pane.noNote'))}</span></p>`;
    const filter = this.backlinkFilter.toLowerCase();
    const linked = this.session.index.backlinks(path).filter((b) => !filter || b.source.toLowerCase().includes(filter) || (this.session.index.texts.get(b.source) ?? '').toLowerCase().includes(filter));
    const lineOf = (source, line) => (this.session.index.texts.get(source) ?? '').split('\n')[line] ?? '';
    const linkedHtml = linked.map((b) => {
      const collapsed = this.collapsed.backlinks.has(b.source);
      return `<div class="search-file"><div class="search-file-head" data-backlink-toggle="${escapeHtml(b.source)}">${icon(collapsed ? 'caretRight' : 'caretDown', 'icon tiny')}${icon(fileIcon(b.source))}<span class="search-file-name" data-open="${escapeHtml(b.source)}">${escapeHtml(fileLabel(b.source))}</span><span class="count">${b.links.length}</span></div>
        ${collapsed ? '' : b.links.map((l) => `<div class="search-hit" data-open="${escapeHtml(b.source)}" data-line="${l.line}">${marked(lineOf(b.source, l.line).trim().slice(0, 240), [l.original ?? ''])}</div>`).join('')}</div>`;
    }).join('');
    let unlinkedHtml = '';
    if (!this.collapsed.unlinked && isNote(path)) {
      const mentions = this.session.index.unlinkedMentions(path);
      unlinkedHtml = mentions.map((m) => `<div class="search-file"><div class="search-file-head">${icon(fileIcon(m.source))}<span class="search-file-name" data-open="${escapeHtml(m.source)}">${escapeHtml(fileLabel(m.source))}</span><span class="count">${m.hits.length}</span></div>
        ${m.hits.slice(0, 20).map((h) => `<div class="search-hit with-action" data-open="${escapeHtml(m.source)}" data-line="${h.line}"><span>${marked(h.text.trim().slice(0, 240), [h.match])}</span><button class="small-button" data-link-mention="${escapeHtml(JSON.stringify({ source: m.source, line: h.line, col: h.col, length: h.length }))}" title="${escapeHtml(t('backlinks.linkTip'))}">${icon('wikilink')}<span>${escapeHtml(t('backlinks.link'))}</span></button></div>`).join('')}</div>`).join('') || `<p class="panel-hint small">${escapeHtml(t('backlinks.noUnlinked'))}</p>`;
    }
    return `<label class="search-box">${icon('search')}<input type="search" data-backlink-filter value="${escapeHtml(this.backlinkFilter)}" placeholder="${escapeHtml(t('backlinks.filter'))}" aria-label="${escapeHtml(t('backlinks.filter'))}"></label>
      <div class="pane-section"><div class="pane-section-head">${icon('backlinks')}<span>${escapeHtml(t('backlinks.linked'))}</span><span class="count">${linked.length}</span></div>${linkedHtml || `<p class="panel-hint small">${escapeHtml(t('backlinks.none'))}</p>`}</div>
      <div class="pane-section"><div class="pane-section-head clickable" data-pane-act="toggleUnlinked">${icon(this.collapsed.unlinked ? 'caretRight' : 'caretDown', 'icon tiny')}${icon('mention')}<span>${escapeHtml(t('backlinks.unlinked'))}</span></div>${unlinkedHtml}</div>`;
  }

  outgoingHtml() {
    const path = this.app.activePath();
    if (!path || !isNote(path)) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('pane.noNote'))}</span></p>`;
    const links = this.session.index.outgoing(path);
    const seen = new Set();
    const rows = [];
    for (const l of links) {
      const key = l.resolved ?? `?${l.path}`;
      if (!l.path || seen.has(key)) continue;
      seen.add(key);
      rows.push(l.resolved
        ? `<div class="nav-row" data-open="${escapeHtml(l.resolved)}" title="${escapeHtml(l.resolved)}">${icon(fileIcon(l.resolved))}<span class="nav-name">${escapeHtml(fileLabel(l.resolved))}</span>${l.embed ? `<span class="nav-ext">${escapeHtml(t('outgoing.embed'))}</span>` : ''}</div>`
        : `<div class="nav-row is-unresolved" data-create-link="${escapeHtml(l.path)}" title="${escapeHtml(t('outgoing.createTip'))}">${icon('unresolved')}<span class="nav-name">${escapeHtml(l.path)}</span><span class="nav-ext">${escapeHtml(t('outgoing.unresolved'))}</span></div>`);
    }
    return rows.length ? `<div class="nav-tree">${rows.join('')}</div>` : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('outgoing.none'))}</span></p>`;
  }

  // ───────────────────────── outline

  outlineHtml() {
    const path = this.app.activePath();
    const meta = path && isNote(path) ? this.session.index.meta.get(path) : null;
    if (!meta) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('pane.noNote'))}</span></p>`;
    if (!meta.headings.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('outline.none'))}</span></p>`;
    const current = this.app.activeView()?.topLine?.() ?? -1;
    const at = meta.headings.reduce((best, h, i) => (h.line <= current ? i : best), -1);
    const filter = this.outlineFilter.toLowerCase();
    const min = Math.min(...meta.headings.map((h) => h.level));
    return `<label class="search-box">${icon('search')}<input type="search" data-outline-filter value="${escapeHtml(this.outlineFilter)}" placeholder="${escapeHtml(t('outline.filter'))}" aria-label="${escapeHtml(t('outline.filter'))}"></label>
      <div class="nav-tree outline-tree">${meta.headings.map((h, i) => (filter && !h.text.toLowerCase().includes(filter) ? '' : `<div class="nav-row outline-row${i === at ? ' is-active' : ''}${this.outlineCollapsed ? (h.level > min ? ' hidden' : '') : ''}" style="--depth:${h.level - min}" data-heading-line="${h.line}" draggable="true" data-heading-text="${escapeHtml(h.text)}" title="${escapeHtml(h.text)}"><span class="outline-level">H${h.level}</span><span class="nav-name">${escapeHtml(h.text)}</span></div>`)).join('')}</div>`;
  }

  // ───────────────────────── properties

  propertiesHtml() {
    const path = this.app.activePath();
    const text = path && isNote(path) ? this.session.text(path) : null;
    let fileSection;
    if (text == null) fileSection = `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('pane.noNote'))}</span></p>`;
    else {
      const { frontmatter } = splitFrontmatter(text);
      const entries = Object.entries(frontmatter ?? {});
      const types = this.session.config.app.propertyTypes ?? {};
      fileSection = `<div class="prop-editor">${entries.map(([key, value]) => {
        const type = types[key] ?? guessType(key, value);
        const input = propertyInput(key, value, type);
        return `<div class="prop-row" data-prop="${escapeHtml(key)}"><button class="prop-key" data-prop-type="${escapeHtml(key)}" title="${escapeHtml(t('properties.typeTip', { type: t(`properties.type.${type}`) }))}">${icon(propertyIcon(key, value))}<span>${escapeHtml(key)}</span></button>${input}
          <button class="icon-button" data-prop-remove="${escapeHtml(key)}" title="${escapeHtml(t('properties.remove'))}">${icon('close', 'icon tiny')}</button></div>`;
      }).join('')}
        <div class="prop-add"><input data-prop-new placeholder="${escapeHtml(t('properties.newName'))}" list="prop-names" aria-label="${escapeHtml(t('properties.newName'))}"><button class="small-button" data-prop-add title="${escapeHtml(t('properties.add'))}">${icon('plus')}<span>${escapeHtml(t('properties.add'))}</span></button></div>
        <datalist id="prop-names">${[...this.session.index.properties().keys()].map((k) => `<option value="${escapeHtml(k)}"></option>`).join('')}</datalist></div>`;
    }
    const all = [...this.session.index.properties().values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    const allSection = all.map((p) => `<div class="nav-row" data-prop-search="${escapeHtml(p.key)}" title="${escapeHtml(t('properties.searchTip'))}">${icon('properties')}<span class="nav-name">${escapeHtml(p.key)}</span><span class="count">${p.count}</span></div>`).join('');
    return `<div class="pane-section"><div class="pane-section-head">${icon('note')}<span>${escapeHtml(t('properties.file'))}</span></div>${fileSection}</div>
      <div class="pane-section"><div class="pane-section-head">${icon('vault')}<span>${escapeHtml(t('properties.all'))}</span><span class="count">${all.length}</span></div><div class="nav-tree">${allSection || `<p class="panel-hint small">${escapeHtml(t('properties.none'))}</p>`}</div></div>`;
  }

  /** Writes one property of the active note (null value: removes it). */
  async setProperty(key, value, rename = null) {
    const path = this.app.activePath();
    const view = this.app.activeView();
    if (!path || !isNote(path)) return;
    const text = view?.type === 'note' && view.path === path ? view.text : this.session.text(path);
    const { frontmatter } = splitFrontmatter(text);
    const data = { ...(frontmatter ?? {}) };
    if (rename && rename !== key) { const entries = Object.entries(data).map(([k, v]) => (k === key ? [rename, v] : [k, v])); for (const k of Object.keys(data)) delete data[k]; Object.assign(data, Object.fromEntries(entries)); key = rename; }
    if (value === null) delete data[key]; else data[key] = value;
    const next = setFrontmatter(text, data);
    if (view?.type === 'note' && view.path === path) view.setText(next); else await this.session.write(path, next);
    this.app.refreshPanels();
  }

  // ───────────────────────── local graph

  renderLocalGraph(side, panel) {
    const path = this.app.activePath();
    if (!this.localGraph || !panel.contains(this.localGraph.el)) {
      this.localGraph?.destroy();
      panel.innerHTML = this.frameHtml(side, 'localgraph', '');
      this.localGraph = new GraphView(this.app, { local: true, path });
      this.localGraphSide = side;
      panel.querySelector('.pane-body').append(this.localGraph.el);
      this.localGraph.rebuild();
    } else {
      this.localGraph.setPath(path);
    }
  }

  vaultChanged() { this.localGraph?.rebuild(); }
}

/** The input for a property value of `type`. */
function propertyInput(key, value, type) {
  const k = escapeHtml(key);
  if (type === 'checkbox') return `<input type="checkbox" data-prop-value="${k}" data-prop-kind="checkbox" ${value === true ? 'checked' : ''} aria-label="${k}">`;
  if (type === 'number') return `<input type="number" data-prop-value="${k}" data-prop-kind="number" value="${escapeHtml(value ?? '')}" aria-label="${k}">`;
  if (type === 'date') return `<input type="date" data-prop-value="${k}" data-prop-kind="date" value="${escapeHtml(String(value ?? '').slice(0, 10))}" aria-label="${k}">`;
  if (type === 'datetime') return `<input type="datetime-local" data-prop-value="${k}" data-prop-kind="datetime" value="${escapeHtml(String(value ?? '').slice(0, 16))}" aria-label="${k}">`;
  if (type === 'list' || type === 'tags') {
    const list = Array.isArray(value) ? value : value == null || value === '' ? [] : [value];
    return `<input type="text" data-prop-value="${k}" data-prop-kind="list" value="${escapeHtml(list.join(', '))}" placeholder="${escapeHtml(t('properties.listHint'))}" aria-label="${k}">`;
  }
  return `<input type="text" data-prop-value="${k}" data-prop-kind="text" value="${escapeHtml(typeof value === 'object' && value !== null ? JSON.stringify(value) : value ?? '')}" aria-label="${k}">`;
}

/** The value an input of a property holds, in the property's type. */
export function propertyValue(input) {
  const kind = input.dataset.propKind;
  if (kind === 'checkbox') return input.checked;
  if (kind === 'number') return input.value === '' ? null : Number(input.value);
  if (kind === 'list') return input.value.split(',').map((x) => x.trim()).filter(Boolean);
  return input.value;
}

export { PROPERTY_TYPES, join };
