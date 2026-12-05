// The side and bottom panels. Each has a title bar (icon, name, tabs, collapse button); a collapsed
// side panel becomes a narrow rail of tab icons, and a click on one opens the panel at that tab.
//   left   Explorer (drives, places, a folder tree) · Outline · Open documents; under them the symbol and emoji palettes
//   (left also) Projects — named lists of files and folders
//   right  Information (line counter, statistics, file details, hashes) · Bookmarks · Find in files · Clipboard history · Character codes
//   bottom Problems (checks + spelling) · Log · Find results
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { KINDS, baseName, dirName, formatSize, kindOf, isTextKind } from '../domain/doctypes.js';
import { outlineOf } from '../domain/outline.js';
import { codeFamily, codeOutline } from '../domain/codeoutline.js';
import { markdownStructure, structureCounts } from '../domain/structure.js';
import { EMOJI_CATEGORIES, codePoints } from '../domain/emoji.js';
import { SYMBOL_CATEGORIES } from '../domain/symbols.js';
import { asciiRows, clipPreview } from '../domain/workspace.js';

export const LEFT_TABS = [['explorer', 'explorer'], ['outline', 'outline'], ['documents', 'closeAll'], ['projects', 'layers']];
export const RIGHT_TABS = [['info', 'fileInfo'], ['structure', 'structure'], ['bookmarks', 'bookmark'], ['search', 'findInFiles'], ['clipboard', 'paste'], ['ascii', 'font']];
export const BOTTOM_TABS = [['problems', 'problems'], ['log', 'logList'], ['results', 'search']];

const PLACE_ICONS = { drive: 'drive', root: 'drive', home: 'homeFolder', desktop: 'desktopFolder', documents: 'documentsFolder', downloads: 'downloadsFolder' };
const fileIcon = (name) => KINDS[kindOf(name)]?.icon ?? 'file';
const time = (ms) => (ms ? new Date(ms).toLocaleString() : '—');

const COLLAPSE_ICONS = { left: 'panelArrowCollapseLeft', right: 'panelArrowCollapseRight', bottom: 'panelArrowCollapseDown' };
const EXPAND_ICONS = { left: 'panelArrowExpandLeft', right: 'panelArrowExpandRight' };
const collapseButton = (side) => `<button class="icon-button panel-collapse" data-panel-collapse="${side}" title="${escapeHtml(t('panel.collapse'))}" aria-label="${escapeHtml(t('panel.collapse'))}">${icon(COLLAPSE_ICONS[side])}</button>`;

/** The bottom panel's title bar is a row of named tabs (Problems | Log), then the open tab's own controls. */
function tabStrip(side, tabs, current, counts = {}, extra = '') {
  return `<div class="panel-header panel-title panel-tabstrip" data-panel-head="${side}">
    <span class="panel-tabs labeled" role="tablist">${tabs.map(([id, glyph]) => `<button class="panel-tab labeled ${id === current ? 'active' : ''}" data-panel-tab="${side}:${id}" role="tab" aria-selected="${id === current}">${icon(glyph)}<span class="panel-tab-label">${escapeHtml(t(`panel.${id}`))}</span>${counts[id] ? `<i class="panel-count">${counts[id]}</i>` : ''}</button>`).join('')}</span>
    <span class="panel-fill"></span>${extra}${collapseButton(side)}
  </div>`;
}

/** A narrow panel scrolls its tab icons: the open one is brought into view. */
function showActiveTab(host) {
  const strip = host.querySelector('.panel-title > .panel-tabs');
  const tab = strip?.querySelector('.panel-tab.active');
  if (!tab || strip.scrollWidth <= strip.clientWidth) return;
  strip.scrollLeft = Math.max(0, tab.offsetLeft - strip.clientWidth + tab.offsetWidth + 4);
}

function head(side, tabs, current, counts = {}, disabled = new Set()) {
  return `<div class="panel-header panel-title" data-panel-head="${side}">
    ${icon(tabs.find(([id]) => id === current)?.[1] ?? 'menu')}<span class="panel-name">${escapeHtml(t(`panel.${current}`))}</span>
    <span class="panel-tabs" role="tablist">${tabs.map(([id, glyph]) => `<button class="panel-tab ${id === current ? 'active' : ''}" data-panel-tab="${side}:${id}" role="tab" aria-selected="${id === current}" ${disabled.has(id) ? `disabled aria-disabled="true" title="${escapeHtml(t(`panel.${id}`))} — ${escapeHtml(t(`panel.${id}Off`))}"` : `title="${escapeHtml(t(`panel.${id}`))}"`}>${icon(glyph)}${counts[id] ? `<i class="panel-badge">${counts[id]}</i>` : ''}</button>`).join('')}</span>
    ${collapseButton(side)}
  </div>`;
}

/** A collapsed side panel: its tab icons in a column, and the expand button. */
function rail(side, tabs, counts = {}, disabled = new Set()) {
  return `<div class="panel-rail-thin">
    <button class="icon-button" data-panel-expand="${side}" title="${escapeHtml(t('panel.expand'))}" aria-label="${escapeHtml(t('panel.expand'))}">${icon(EXPAND_ICONS[side])}</button>
    ${tabs.map(([id, glyph]) => `<button class="icon-button rail-tab" data-panel-open="${side}:${id}" ${disabled.has(id) ? 'disabled aria-disabled="true"' : ''} title="${escapeHtml(t(`panel.${id}`))}${disabled.has(id) ? ` — ${escapeHtml(t(`panel.${id}Off`))}` : ''}">${icon(glyph)}${counts[id] ? `<i class="panel-badge">${counts[id]}</i>` : ''}</button>`).join('')}
  </div>`;
}

// ───────────────────────── left

export function renderLeft(app, host) {
  const s = app.settings();
  if (!s.leftOpen) { host.innerHTML = rail('left', LEFT_TABS); host.dataset.shownTab = ''; return; }
  const tab = s.leftTab;
  let body = '';
  if (tab === 'explorer') body = explorerBody(app);
  else if (tab === 'outline') body = outlineBody(app);
  else if (tab === 'projects') body = projectsBody(app);
  else body = documentsBody(app);
  // Opening or closing a folder draws the panel again: the same tab keeps its scroll positions,
  // so the folder stays where it was and only what is below it changes.
  const keep = host.dataset.shownTab === tab ? SCROLLERS.map((sel) => [sel, host.querySelector(sel)?.scrollTop ?? 0, host.querySelector(sel)?.scrollLeft ?? 0]) : [];
  // Explorer: the place buttons and tools stay put; only the folder tree scrolls (panels.css .explorer-body).
  host.innerHTML = head('left', LEFT_TABS, tab) + `<div class="panel-body ${tab === 'explorer' && app.desktop ? 'explorer-body' : ''}">${body}</div>` + paletteDock(app, 'symbol') + paletteDock(app, 'emoji');
  host.dataset.shownTab = tab;
  showActiveTab(host);
  for (const [sel, top, left] of keep) {
    const el = host.querySelector(sel);
    if (el) { el.scrollTop = top; el.scrollLeft = left; }
  }
}
const SCROLLERS = ['.panel-body', '.explorer-tree', '.explorer-places', '.symbol-grid', '.symbol-tabs', '.emoji-grid', '.emoji-tabs'];

function explorerBody(app) {
  const ex = app.state.explorer;
  if (!app.desktop) {
    return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('explorer.web'))}</span></p><div class="panel-actions"><button class="button small" data-command="open">${icon('folderOpen')}<span>${escapeHtml(t('action.open'))}</span></button></div>`;
  }
  const places = (ex.places ?? []).map((p) => `<button class="place ${ex.root && samePath(ex.root, p.path) ? 'active' : ''}" data-explorer-root="${escapeHtml(p.path)}" title="${escapeHtml(p.path)}">${icon(PLACE_ICONS[p.kind] ?? 'folder')}<span>${escapeHtml(p.kind === 'drive' || p.kind === 'root' ? p.name : t(`place.${p.kind}`, null, p.name))}</span></button>`).join('');
  const tools = `<div class="explorer-tools">
    <button class="icon-button" data-explorer="up" ${ex.root && dirName(ex.root) ? '' : 'disabled'} title="${escapeHtml(t('explorer.up'))}">${icon('folderUp')}</button>
    <button class="icon-button" data-explorer="choose" title="${escapeHtml(t('explorer.choose'))}">${icon('folderOpen')}</button>
    <button class="icon-button" data-explorer="docFolder" ${app.activeDoc()?.path && !app.activeDoc().web ? '' : 'disabled'} title="${escapeHtml(t('explorer.docFolder'))}">${icon('goTo')}</button>
    <button class="icon-button" data-explorer="refresh" title="${escapeHtml(t('explorer.refresh'))}">${icon('refresh')}</button>
    <button class="icon-button ${ex.showHidden ? 'active' : ''}" data-explorer="hidden" title="${escapeHtml(t('explorer.hidden'))}">${icon('eye')}</button>
    <button class="icon-button" data-explorer="collapseAll" title="${escapeHtml(t('explorer.collapseAll'))}">${icon('foldAll')}</button>
  </div>`;
  const tree = ex.root ? `<div class="explorer-path" title="${escapeHtml(ex.root)}">${icon('folder')}<span>${escapeHtml(ex.root)}</span></div><div class="explorer-tree" role="tree">${treeRows(app, ex.root, 0)}</div>` : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('explorer.pick'))}</span></p>`;
  return `<div class="explorer-places">${places}</div>${tools}${tree}`;
}

function treeRows(app, dir, depth) {
  const ex = app.state.explorer;
  const entries = ex.cache.get(dir);
  if (!entries) { app.loadDir(dir); return `<div class="tree-row muted" style="--depth:${depth}">${icon('hourglass')}<span>${escapeHtml(t('explorer.loading'))}</span></div>`; }
  if (entries.error) return `<div class="tree-row danger-text" style="--depth:${depth}">${icon('error')}<span>${escapeHtml(entries.error)}</span></div>`;
  if (!entries.length) return `<div class="tree-row muted" style="--depth:${depth}"><span>${escapeHtml(t('explorer.empty'))}</span></div>`;
  const active = app.activeDoc()?.path;
  return entries.map((e) => {
    if (e.dir) {
      const open = ex.expanded.has(e.path);
      return `<div class="tree-row folder ${open ? 'open' : ''}" style="--depth:${depth}" data-tree-dir="${escapeHtml(e.path)}" role="treeitem" aria-expanded="${open}" title="${escapeHtml(e.path)}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}${icon('folder')}<span>${escapeHtml(e.name)}</span></div>${open ? treeRows(app, e.path, depth + 1) : ''}`;
    }
    return `<div class="tree-row file ${active && samePath(active, e.path) ? 'current' : ''}" style="--depth:${depth}" data-tree-file="${escapeHtml(e.path)}" role="treeitem" title="${escapeHtml(`${e.path}\n${formatSize(e.size)} · ${time(e.mtime)}`)}"><i class="tree-spacer"></i>${icon(fileIcon(e.name))}<span>${escapeHtml(e.name)}</span><small>${escapeHtml(formatSize(e.size))}</small></div>`;
  }).join('');
}

const samePath = (a, b) => String(a).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() === String(b).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

function outlineBody(app) {
  const doc = app.activeDoc();
  const text = doc && isTextKind(doc.kind) && !app.state.showStart;
  // Code files: the function list (classes, functions, methods); Markdown and HTML: the headings.
  const code = text && doc.kind === 'text';
  const items = !text ? [] : code ? codeOutline(app.editor().text(doc), doc.name) : outlineOf(doc.kind, app.editor().text(doc));
  if (!items.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t(code ? (codeFamily(doc.name) ? 'outline.noFunctions' : 'outline.text') : 'outline.empty'))}</span></p>`;
  if (code) {
    const min = Math.min(...items.map((item) => item.level));
    const glyph = { class: 'fnClass', function: 'fnFunction', method: 'fnMethod', section: 'fnSection', key: 'fnSection' };
    return `<div class="outline-head muted">${icon('fnFunction')}<span>${escapeHtml(t('outline.functions', { n: items.length }))}</span></div><div class="outline-list" role="tree">${items.map((item, index) => `<button class="outline-item code-item kind-${item.kind}" style="--depth:${item.level - min}" data-outline-line="${item.line}" data-outline-index="${index}" role="treeitem" title="${escapeHtml(item.text)} — ${escapeHtml(t('status.line', { n: item.line }))}">${icon(glyph[item.kind] ?? 'fnFunction')}<span>${escapeHtml(item.text)}</span></button>`).join('')}</div>`;
  }
  const min = Math.min(...items.map((item) => item.level));
  return `<div class="outline-list" role="tree">${items.map((item, index) => `<button class="outline-item level-${item.level}" style="--depth:${item.level - min}" data-outline-line="${item.line}" data-outline-index="${index}" role="treeitem" title="${escapeHtml(item.text)} — ${escapeHtml(t('status.line', { n: item.line }))}">${icon(item.level <= 1 ? 'heading1' : item.level === 2 ? 'heading2' : item.level === 3 ? 'heading3' : 'heading')}<span>${escapeHtml(item.text || '—')}</span></button>`).join('')}</div>`;
}

function documentsBody(app) {
  const docs = app.state.docs;
  if (!docs.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('documents.empty'))}</span></p>`;
  return `<div class="doc-list">${docs.map((doc) => `<div class="doc-row ${doc.id === app.state.activeId ? 'current' : ''} ${app.isDirty(doc) ? 'dirty' : ''}" data-tab="${doc.id}" title="${escapeHtml(doc.path ?? doc.name)}">${icon(KINDS[doc.kind]?.icon ?? 'file')}<span class="name">${escapeHtml(doc.name)}</span><span class="tab-dirty">●</span><small>${escapeHtml(doc.path && !doc.web ? dirName(doc.path) : t('status.new'))}</small><button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('action.closeTab'))}">${icon('close')}</button></div>`).join('')}</div>`;
}

/**
 * The palettes at the bottom of the left panel: symbols (math, arrows, units …), then emoji. Each has a
 * title bar (fold), category tabs and the characters, and a splitter above it while open. The two use
 * their own class names (symbol-* / emoji-*) and data attributes, with the same look (panels.css).
 */
const PALETTES = {
  symbol: { categories: SYMBOL_CATEGORIES, recent: 'symbolRecent', icon: 'symbol', recentSample: '↺', first: 'math' },
  emoji: { categories: EMOJI_CATEGORIES, recent: 'emojiRecent', icon: 'emoji', recentSample: '🕘', first: 'smileys' },
};
function paletteDock(app, k) {
  const s = app.settings();
  const p = PALETTES[k];
  const open = s[`${k}Open`];
  const recent = app.state[p.recent] ?? [];
  // Folds downward when open, unfolds upward when folded (the same arrows as the bottom panel).
  const toggle = `<button class="icon-button ${k}-fold palette-fold" data-${k}-toggle title="${escapeHtml(t(open ? `${k}.hide` : `${k}.show`))}" aria-expanded="${open}">${icon(open ? 'panelArrowCollapseDown' : 'panelArrowExpandUp')}</button>`;
  const headHtml = `<div class="${k}-head palette-head" data-${k}-toggle>${icon(p.icon)}<span>${escapeHtml(t(`${k}.title`))}</span><span class="grow"></span>${toggle}</div>`;
  if (!open) return `<div class="${k}-dock palette-dock closed" data-palette="${k}">${headHtml}</div>`;
  const tab = s[`${k}Tab`] === 'recent' && !recent.length ? p.first : s[`${k}Tab`];
  const tabs = [['recent', p.recentSample], ...p.categories.map((c) => [c.id, c.sample])]
    .map(([id, sample]) => `<button class="${k}-tab palette-tab ${id === tab ? 'active' : ''}" data-${k}-tab="${id}" title="${escapeHtml(t(`${k}.${id}`))}" ${id === 'recent' && !recent.length ? 'disabled' : ''}>${escapeHtml(sample)}</button>`).join('');
  const items = tab === 'recent' ? recent : p.categories.find((c) => c.id === tab)?.items ?? [];
  const grid = items.map((e) => `<button class="${k}-cell palette-cell" data-${k}="${escapeHtml(e)}" title="${escapeHtml(codePoints(e))}">${escapeHtml(e)}</button>`).join('');
  // A splitter above it (drag to resize, the height is kept).
  const split = `<div class="splitter horizontal ${k}-split palette-split" data-split="${k}" title="${escapeHtml(t(`tip.${k}Splitter`))}" role="separator" aria-orientation="horizontal"></div>`;
  return `${split}<div class="${k}-dock palette-dock" data-palette="${k}" style="height:${s[`${k}Height`]}px" role="group" aria-label="${escapeHtml(t(`${k}.title`))}">${headHtml}<div class="${k}-tabs palette-tabs" role="tablist">${tabs}</div><div class="${k}-grid palette-grid">${grid}</div></div>`;
}

// ───────────────────────── right

export function renderRight(app, host) {
  const s = app.settings();
  const counts = { bookmarks: app.bookmarkLines().length || 0, search: app.state.search?.hits?.length || 0 };
  // The Structure tab is on for Markdown documents and off (greyed) for the others.
  const doc = app.state.showStart ? null : app.activeDoc();
  const disabled = new Set(doc?.kind === 'markdown' ? [] : ['structure']);
  if (!s.rightOpen) { host.innerHTML = rail('right', RIGHT_TABS, counts, disabled); host.dataset.shownTab = ''; return; }
  const tab = s.rightTab;
  const body = tab === 'info' ? infoBody(app) : tab === 'structure' ? structureBody(app, doc) : tab === 'bookmarks' ? bookmarksBody(app) : tab === 'clipboard' ? clipboardBody(app) : tab === 'ascii' ? asciiBody() : searchBody(app);
  const keep = host.dataset.shownTab === tab ? host.querySelector('.panel-body')?.scrollTop ?? 0 : 0;
  host.innerHTML = head('right', RIGHT_TABS, tab, counts, disabled) + `<div class="panel-body">${body}</div>`;
  host.dataset.shownTab = tab;
  showActiveTab(host);
  if (keep) host.querySelector('.panel-body').scrollTop = keep;
}

const STRUCTURE_ICONS = { frontMatter: 'fileInfo', paragraph: 'textTool', bullets: 'listBullet', ordered: 'listOrdered', tasks: 'listTask', table: 'table', code: 'codeBlock', quote: 'quote', image: 'image', rule: 'horizontalRule', html: 'codeInline' };
const HEADING_ICONS = ['heading1', 'heading2', 'heading3', 'heading', 'heading', 'heading'];

/** The Structure tab: the headings as a tree with the blocks under each; the section with the cursor is marked. */
function structureBody(app, doc) {
  if (!doc || doc.kind !== 'markdown') return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('panel.structureOff'))}</span></p>`;
  const nodes = markdownStructure(app.editor().text(doc));
  if (!nodes.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('structure.empty'))}</span></p>`;
  const cursor = app.editor().cursorInfo?.().line ?? 0;
  const counts = structureCounts(nodes);
  const detail = (n) => {
    if (n.type === 'table') return t('structure.tableSize', { columns: n.columns, rows: n.rows });
    if (n.type === 'code') return t('structure.codeLines', { n: n.lines });
    if (n.type === 'tasks') return t('structure.tasksDone', { done: n.done, n: n.count });
    if (n.count) return t('structure.items', { n: n.count });
    return '';
  };
  // The heading whose section holds the cursor: the last heading that starts at or before it.
  let current = null;
  const findCurrent = (list) => { for (const n of list) { if (n.type === 'heading' && n.line <= cursor) current = n; if (n.children) findCurrent(n.children); } };
  findCurrent(nodes);
  const row = (n, depth) => {
    const heading = n.type === 'heading';
    const glyph = heading ? HEADING_ICONS[n.level - 1] : STRUCTURE_ICONS[n.type] ?? 'file';
    const kind = t(`structure.${n.type}`);
    const label = heading ? n.label : n.label || kind;
    const info = heading ? '' : detail(n);
    const html = `<button class="structure-item ${heading ? `heading level-${n.level}` : 'block'} ${n === current ? 'current' : ''}" style="--depth:${depth}" data-goto-line="${n.line}" title="${escapeHtml(`${kind}: ${label}`)} — ${escapeHtml(t('status.line', { n: n.line }))}">${icon(glyph)}<span class="structure-label">${escapeHtml(label)}</span>${info ? `<small>${escapeHtml(info)}</small>` : ''}</button>`;
    return html + (n.children ?? []).map((c) => row(c, depth + 1)).join('');
  };
  const chips = ['heading', 'paragraph', 'bullets', 'ordered', 'tasks', 'table', 'code', 'image', 'quote'].filter((k) => counts[k]).map((k) => `<span class="structure-chip" title="${escapeHtml(t(`structure.${k}`))}">${icon(k === 'heading' ? 'heading' : STRUCTURE_ICONS[k])}<b>${counts[k]}</b></span>`).join('');
  return `<div class="structure-summary">${chips}</div><div class="structure-tree" role="tree">${nodes.map((n) => row(n, 0)).join('')}</div>`;
}

const row = (glyph, label, value, attrs = '') => `<div class="info-row" ${attrs}><span class="info-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="info-value" title="${escapeHtml(value)}">${escapeHtml(value)}</span></div>`;

function infoBody(app) {
  const doc = app.state.showStart ? null : app.activeDoc();
  if (!doc) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('info.none'))}</span></p>`;
  const info = app.docInfo(doc);
  const parts = [`<div class="info-name">${icon(KINDS[doc.kind]?.icon ?? 'file')}<b>${escapeHtml(doc.name)}</b></div>`];
  if (info.lineCounter) {
    const { line, lines, col, selectedLines } = info.lineCounter;
    parts.push(`<div class="line-counter" title="${escapeHtml(t('info.lineCounterTip'))}"><div><b>${line.toLocaleString()}</b><small>${escapeHtml(t('info.currentLine'))}</small></div><div><b>${lines.toLocaleString()}</b><small>${escapeHtml(t('info.totalLines'))}</small></div><div><b>${col.toLocaleString()}</b><small>${escapeHtml(t('info.column'))}</small></div>${selectedLines ? `<div><b>${selectedLines.toLocaleString()}</b><small>${escapeHtml(t('info.selectedLines'))}</small></div>` : ''}</div>`);
  }
  parts.push(`<h3 class="info-sub">${icon('file')}<span>${escapeHtml(t('info.document'))}</span></h3>`);
  parts.push(row('folder', t('info.location'), doc.path && !doc.web ? dirName(doc.path) : t('status.new')));
  parts.push(row('codeFile', t('info.kind'), t(`kind.${doc.kind}`)));
  if (info.syntax) parts.push(row('syntax', t('info.syntax'), info.syntax));
  if (isTextKind(doc.kind)) {
    parts.push(row('encoding', t('stats.encoding'), `${app.encodingLabel(doc.encoding)} · ${doc.eol.toUpperCase()}`));
    const st = info.stats;
    parts.push(`<h3 class="info-sub">${icon('wordCount')}<span>${escapeHtml(t('info.statistics'))}</span></h3>`);
    for (const [glyph, key, value] of [['wordCount', 'stats.words', st.words], ['textTool', 'stats.chars', st.chars], ['trimSpace', 'stats.noSpaces', st.noSpaces], ['notes', 'stats.paragraphs', st.paragraphs], ['clock', 'stats.reading', t('stats.minutes', { n: st.minutes })], ['bookmark', 'panel.bookmarks', app.bookmarkLines().length]]) parts.push(row(glyph, t(key), typeof value === 'number' ? value.toLocaleString() : value));
  } else if (doc.kind === 'hex') {
    parts.push(row('hexFile', t('info.bytes'), `${doc.bytes.length.toLocaleString()} (${formatSize(doc.bytes.length)})`));
  }
  const d = app.state.details.get(doc.path);
  if (doc.path && !doc.web && app.desktop) {
    parts.push(`<h3 class="info-sub">${icon('calendar')}<span>${escapeHtml(t('info.file'))}</span></h3>`);
    if (d) {
      parts.push(row('hexFile', t('info.size'), `${formatSize(d.size)} (${d.size.toLocaleString()} B)`));
      parts.push(row('calendar', t('info.created'), time(d.created)));
      parts.push(row('edit', t('info.modified'), time(d.modified)));
      parts.push(row('clock', t('info.accessed'), time(d.accessed)));
      parts.push(row('lock', t('info.attributes'), [d.readonly ? t('info.readonly') : '', d.hidden ? t('info.hidden') : ''].filter(Boolean).join(', ') || '—'));
    } else { app.loadDetails(doc.path); parts.push(`<p class="muted">${escapeHtml(t('explorer.loading'))}</p>`); }
  }
  const h = app.state.hashes.get(doc.path ?? `doc:${doc.id}`);
  parts.push(`<h3 class="info-sub">${icon('hashTool')}<span>${escapeHtml(t('info.hashes'))}</span><span class="grow"></span><button class="small-button" data-info="hashes">${icon('hashTool')}<span>${escapeHtml(t('info.computeHashes'))}</span></button></h3>`);
  if (h) for (const [name, value] of Object.entries(h)) parts.push(`<div class="hash-row"><b>${escapeHtml(name.toUpperCase())}</b><code title="${escapeHtml(value)}">${escapeHtml(value)}</code><button class="icon-button" data-copy="${escapeHtml(value)}" title="${escapeHtml(t('action.copy'))}">${icon('copy')}</button></div>`);
  parts.push(`<div class="panel-actions"><button class="button small" data-info="copyAll">${icon('copy')}<span>${escapeHtml(t('info.copyAll'))}</span></button></div>`);
  return parts.join('');
}

function bookmarksBody(app) {
  const doc = app.activeDoc();
  const lines = app.bookmarkLines();
  const tools = `<div class="explorer-tools">
    <button class="icon-button" data-command="bookmarkToggle" title="${escapeHtml(app.commandTip('bookmarkToggle'))}">${icon('bookmark')}</button>
    <button class="icon-button" data-command="bookmarkPrev" title="${escapeHtml(app.commandTip('bookmarkPrev'))}">${icon('bookmarkPrev')}</button>
    <button class="icon-button" data-command="bookmarkNext" title="${escapeHtml(app.commandTip('bookmarkNext'))}">${icon('bookmarkNext')}</button>
    <button class="icon-button" data-command="bookmarkClear" title="${escapeHtml(app.commandTip('bookmarkClear'))}">${icon('bookmarkClear')}</button></div>`;
  if (!doc || !isTextKind(doc.kind) || !lines.length) return `${tools}<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('bookmarks.empty'))}</span></p>`;
  const state = doc.state;
  return tools + `<div class="result-list">${lines.map((n) => `<button class="result-row" data-goto-line="${n}" data-bookmark="${n}"><b>${n}</b><span>${escapeHtml(state.doc.line(n).text.trim().slice(0, 120) || '—')}</span></button>`).join('')}</div>`;
}

function searchBody(app) {
  if (!app.desktop) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('search.web'))}</span></p>`;
  const s = app.state.search;
  const form = `<form class="search-form" data-search-form>
    <div class="search-box">${icon('search')}<input name="query" value="${escapeHtml(s.query)}" placeholder="${escapeHtml(t('search.query'))}" /></div>
    <div class="search-box" title="${escapeHtml(t('search.replaceWith'))}">${icon('replace')}<input name="replacement" value="${escapeHtml(s.replacement ?? '')}" placeholder="${escapeHtml(t('search.replaceWith'))}" /></div>
    <div class="search-box" title="${escapeHtml(t('search.folder'))}">${icon('folder')}<input name="dir" value="${escapeHtml(s.dir || app.state.explorer.root || '')}" placeholder="${escapeHtml(t('search.folder'))}" /><button type="button" class="icon-button" data-search="chooseDir" title="${escapeHtml(t('explorer.choose'))}">${icon('folderOpen')}</button></div>
    <div class="search-box" title="${escapeHtml(t('search.extensionsTip'))}">${icon('filter')}<input name="ext" value="${escapeHtml(s.ext)}" placeholder="md, html, txt" /></div>
    <div class="search-options"><label><input type="checkbox" name="caseSensitive" ${s.caseSensitive ? 'checked' : ''}/> ${escapeHtml(t('search.case'))}</label><label><input type="checkbox" name="wholeWord" ${s.wholeWord ? 'checked' : ''}/> ${escapeHtml(t('search.word'))}</label><span class="grow"></span><button class="button small primary" type="submit">${icon('findInFiles')}<span>${escapeHtml(t('search.run'))}</span></button></div>
  </form>`;
  if (s.busy) return `${form}<p class="panel-hint">${icon('hourglass')}<span>${escapeHtml(t('search.busy'))}</span></p>`;
  if (!s.hits) return form;
  const groups = new Map();
  for (const hit of s.hits) { if (!groups.has(hit.path)) groups.set(hit.path, []); groups.get(hit.path).push(hit); }
  const summary = `<p class="muted search-summary">${escapeHtml(t('search.summary', { hits: s.hits.length, files: groups.size, scanned: s.files }))}${s.truncated ? ` · ${escapeHtml(t('search.truncated'))}` : ''}</p>${s.hits.length ? `<div class="search-replace-row"><button type="button" class="button small danger" data-search="replaceAll" title="${escapeHtml(t('search.replaceAllTip'))}">${icon('replace')}<span>${escapeHtml(t('search.replaceAll'))}</span></button></div>` : ''}`;
  return form + summary + `<div class="result-list">${[...groups].map(([path, hits]) => `<div class="result-file" title="${escapeHtml(path)}">${icon(fileIcon(path))}<b>${escapeHtml(baseName(path))}</b><small>${hits.length}</small></div>${hits.map((h) => `<button class="result-row" data-search-hit="${escapeHtml(path)}" data-line="${h.line}" data-col="${h.column}"><b>${h.line}</b><span>${escapeHtml(h.text.trim())}</span></button>`).join('')}`).join('')}</div>`;
}

// ───────────────────────── bottom

export function renderBottom(app, host) {
  const s = app.settings();
  const problems = app.state.problems;
  const counts = { problems: problems.length, log: app.state.log.length, results: app.state.findResults?.total ?? 0 };
  const tab = s.bottomTab;
  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.filter((p) => p.severity === 'warning').length;
  const extra = tab === 'problems'
    ? `<span class="problem-counts">${icon('error', 'icon tiny')}${errors} ${icon('warning', 'icon tiny')}${warnings} ${icon('info', 'icon tiny')}${problems.length - errors - warnings}</span>`
    : tab === 'results'
      ? `<button class="small-button" data-results="clear" ${app.state.findResults ? '' : 'disabled'}>${icon('clearHistory')}<span>${escapeHtml(t('results.clear'))}</span></button>`
      : `<button class="small-button" data-log="clear">${icon('clearHistory')}<span>${escapeHtml(t('log.clear'))}</span></button>`;
  const body = tab === 'problems' ? problemsBody(app) : tab === 'results' ? resultsBody(app) : logBody(app);
  host.innerHTML = tabStrip('bottom', BOTTOM_TABS, tab, counts, extra) +`<div class="panel-body">${body}</div>`;
}

function problemsBody(app) {
  const problems = app.state.problems;
  if (!problems.length) return `<p class="panel-hint">${icon('check')}<span>${escapeHtml(t(app.activeDoc() ? 'problems.none' : 'problems.noDoc'))}</span></p>`;
  return `<div class="problem-list">${problems.map((p, index) => `<button class="problem-row ${p.severity}" data-problem-index="${index}" data-goto-line="${p.line}" data-goto-col="${p.col}">${icon(p.severity === 'error' ? 'error' : p.severity === 'warning' ? 'warning' : 'info')}<span class="problem-text">${escapeHtml(p.code === 'spelling' ? t('problem.spelling', { word: p.params.word }) : t(`problem.${p.code}`, p.params))}</span><small>${escapeHtml(t('problem.at', { line: p.line, col: p.col }))}</small></button>`).join('')}</div>`;
}

function logBody(app) {
  const log = app.state.log;
  if (!log.length) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('log.empty'))}</span></p>`;
  return `<div class="log-list">${[...log].map((e, index) => [e, index]).reverse().map(([e, index]) => `<div class="log-row ${e.kind}" data-log-index="${index}">${icon(e.kind === 'error' ? 'error' : e.kind === 'success' ? 'check' : e.kind === 'warning' ? 'warning' : 'info')}<time>${escapeHtml(new Date(e.at).toLocaleTimeString())}</time><span>${escapeHtml(e.text)}</span></div>`).join('')}</div>`;
}

// ───────────────────────── Projects (left), Clipboard history and Character codes (right), Find results (bottom)

/** Projects: named lists of files and folders. A file opens, a folder shows in the Explorer. */
function projectsBody(app) {
  const projects = app.state.projects;
  const tools = `<div class="explorer-tools">
    <button class="icon-button" data-project="new" title="${escapeHtml(t('project.new'))}">${icon('plus')}</button>
    <button class="icon-button" data-project="import" title="${escapeHtml(t('project.import'))}">${icon('folderOpen')}</button>
    <button class="icon-button" data-project="collapse" title="${escapeHtml(t('explorer.collapseAll'))}" ${projects.length ? '' : 'disabled'}>${icon('foldAll')}</button></div>`;
  if (!projects.length) return `${tools}<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('project.empty'))}</span></p>`;
  const active = app.activeDoc()?.path;
  const rows = projects.map((p) => `<div class="tree-row folder project-row ${p.open ? 'open' : ''}" style="--depth:0" data-project-id="${p.id}" title="${escapeHtml(p.name)}">${icon(p.open ? 'caretDown' : 'caretRight', 'icon tiny')}${icon('layers')}<span>${escapeHtml(p.name)}</span><small>${p.items.length}</small></div>${p.open ? (p.items.length ? p.items.map((item) => `<div class="tree-row ${item.dir ? 'folder' : 'file'} ${active && !item.dir && active.toLowerCase() === item.path.toLowerCase() ? 'current' : ''}" style="--depth:1" data-project-item="${escapeHtml(item.path)}" data-project-of="${p.id}" data-dir="${item.dir}" title="${escapeHtml(item.path)}"><i class="tree-spacer"></i>${icon(item.dir ? 'folder' : fileIcon(item.path))}<span>${escapeHtml(baseName(item.path))}</span><small>${escapeHtml(dirName(item.path))}</small></div>`).join('') : `<div class="tree-row muted" style="--depth:1"><span>${escapeHtml(t('project.noItems'))}</span></div>`) : ''}`).join('');
  return `${tools}<div class="explorer-tree project-tree" role="tree">${rows}</div>`;
}

/** Clipboard history: what was copied while the program runs, newest first; a click types it at the cursor. */
function clipboardBody(app) {
  const list = app.state.clipHistory;
  const tools = `<div class="explorer-tools"><span class="muted clip-count">${escapeHtml(t('clip.count', { n: list.length }))}</span><span class="grow"></span><button class="icon-button" data-clip-clear title="${escapeHtml(t('clip.clear'))}" ${list.length ? '' : 'disabled'}>${icon('clearHistory')}</button></div>`;
  if (!list.length) return `${tools}<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('clip.empty'))}</span></p>`;
  return tools + `<div class="result-list clip-list">${list.map((text, i) => `<button class="result-row clip-row" data-clip="${i}" title="${escapeHtml(text.length > 600 ? `${text.slice(0, 600)}…` : text)}"><b>${i + 1}</b><span>${escapeHtml(clipPreview(text))}</span><small>${text.length.toLocaleString()}</small></button>`).join('')}</div>`;
}

let asciiCache = null;
/** Character codes 0–255 (Notepad++'s ASCII Codes Insertion Panel): a click types the character. */
function asciiBody() {
  asciiCache ??= asciiRows();
  const head = `<div class="ascii-row ascii-head"><span>${escapeHtml(t('ascii.dec'))}</span><span>Hex</span><span>${escapeHtml(t('ascii.char'))}</span><span>HTML</span></div>`;
  return `<div class="ascii-table" role="grid">${head}${asciiCache.map((r) => `<button class="ascii-row ${r.control ? 'control' : ''}" data-ascii="${r.code}" title="${escapeHtml(t('ascii.tip', { dec: r.code, hex: r.hex }))}"><span>${r.code}</span><span>${r.hex}</span><b>${escapeHtml(r.shown)}</b><span>${escapeHtml(r.entity || `&#${r.code};`)}</span></button>`).join('')}</div>`;
}

/** Find results: every match of the last Find all, by document; a click goes to the match. */
function resultsBody(app) {
  const r = app.state.findResults;
  if (!r) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('results.none'))}</span></p>`;
  const summary = `<p class="muted search-summary">${escapeHtml(t('results.summary', { query: r.query, n: r.total, docs: r.groups.length }))}${r.truncated ? ` · ${escapeHtml(t('search.truncated'))}` : ''}</p>`;
  if (!r.total) return summary;
  const mark = (h) => `${escapeHtml(h.text.slice(Math.max(0, h.start - 60), h.start).trimStart())}<mark>${escapeHtml(h.text.slice(h.start, h.end) || ' ')}</mark>${escapeHtml(h.text.slice(h.end, h.end + 120))}`;
  return summary + `<div class="result-list find-results">${r.groups.map((g) => `<div class="result-file" title="${escapeHtml(g.path ?? g.name)}">${icon(fileIcon(g.name))}<b>${escapeHtml(g.name)}</b><small>${g.hits.length}</small></div>${g.hits.map((h, i) => `<button class="result-row" data-find-hit="${g.docId}" data-hit="${i}"><b>${h.line}</b><span>${mark(h)}</span></button>`).join('')}`).join('')}</div>`;
}
