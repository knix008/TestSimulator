// The note popups: quick switcher, command palette, file recovery, templates, graph settings,
// export, shortcuts, vaults and print; and the Settings pages Editor, Files and links, Plugins and
// Daily notes. popup.js draws the frame and owns the bridge (api); these return true from the event
// hooks when they handled the event.
import { t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { fuzzy } from './domain/search.js';
import { formatDate } from './domain/dates.js';
import { basename, dirname, stem, extname } from './domain/paths.js';
import { conflicts, displayKey, effectiveKeys, keyFromEvent } from './domain/hotkeys.js';
import { GRAPH_DEFAULTS, normalizeGraphSettings } from './notes/graphview.js';
import { EMOJI, EMOJI_CATEGORY_IDS, ICON_CATEGORY_IDS, ICON_COLORS, iconCategories, tintedIcon } from './domain/iconsets.js';
import {
  ATTACHMENT_LOCATIONS, CORE_PLUGINS, DELETE_MODES, EDITOR_FONT_SIZE, LINE_HEIGHTS, LINK_FORMATS, NEW_NOTE_LOCATIONS, NOTE_MODES,
  PLUGIN_ICONS, PRINT_KEY, PROPERTY_DISPLAY, RECOVERY_DAYS, RECOVERY_MINUTES, TAB_SIZES,
} from './domain/settings.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const catalog = () => { try { return JSON.parse(globalThis.localStorage?.getItem('mymdshare.commands') ?? '[]'); } catch { return []; } };
const PALETTE_RECENT = 'mymdshare.palette.recent';
const MAX_ROWS = 9;

/** Text with the fuzzy-matched letters marked. */
function marked(text, positions) {
  if (!positions?.length) return esc(text);
  const set = new Set(positions);
  let out = '';
  let open = false;
  for (let i = 0; i < text.length; i++) {
    const on = set.has(i);
    if (on && !open) { out += '<mark>'; open = true; }
    if (!on && open) { out += '</mark>'; open = false; }
    out += esc(text[i]);
  }
  return open ? `${out}</mark>` : out;
}

const fileIcon = (path) => {
  const ext = extname(path);
  if (ext === 'md') return 'note';
  if (ext === 'canvas') return 'canvas';
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif', 'ico'].includes(ext)) return 'imageNote';
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', '3gp'].includes(ext)) return 'audioFile';
  if (['mp4', 'webm', 'ogv', 'mov', 'mkv'].includes(ext)) return 'videoFile';
  if (ext === 'pdf') return 'pdfExport';
  if (!ext) return 'folder';
  return 'file';
};

let A = null; // popup.js api
let local = {};

export function init(api) {
  A = api;
  local = {};
}

const P = () => A.P();
const s = () => A.s();

// ───────────────────────── quick switcher (also: choose a file, a folder, a note to merge into)

function switcherItems() {
  const p = P();
  const query = local.query ?? '';
  const mode = p.mode ?? 'open';
  const files = (p.files ?? []).map((f) => (typeof f === 'string' ? { path: f } : f));
  const recent = p.recent ?? [];
  let list;
  if (!query.trim()) {
    const order = new Map(recent.map((path, i) => [path, i]));
    list = [...files].sort((a, b) => (order.get(a.path) ?? 1e9) - (order.get(b.path) ?? 1e9) || (b.mtime ?? 0) - (a.mtime ?? 0))
      .slice(0, MAX_ROWS).map((f) => ({ ...f, positions: [] }));
  } else {
    list = [];
    for (const f of files) {
      const shown = mode === 'folder' ? (f.path || '/') : f.path.replace(/\.md$/i, '');
      const hit = fuzzy(query, shown);
      // Aliases count as names (shown after the path).
      const alias = (f.aliases ?? []).map((a) => ({ a, m: fuzzy(query, a) })).filter((x) => x.m.score >= 0).sort((x, y) => y.m.score - x.m.score)[0];
      const score = Math.max(hit.score, alias ? alias.m.score - 5 : -1);
      if (score < 0) continue;
      list.push({ ...f, score, positions: hit.score >= (alias ? alias.m.score - 5 : -1) ? hit.positions : [], alias: hit.score >= 0 && (!alias || hit.score >= alias.m.score - 5) ? '' : alias.a });
    }
    list.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
    list = list.slice(0, MAX_ROWS);
  }
  const exact = files.some((f) => f.path.replace(/\.md$/i, '').toLowerCase() === query.trim().toLowerCase() || stem(f.path).toLowerCase() === query.trim().toLowerCase());
  const canCreate = (mode === 'open' || mode === 'link') && query.trim() && !exact;
  return { list, canCreate, query };
}

function renderSwitcher() {
  const p = P();
  const mode = p.mode ?? 'open';
  const { list, canCreate, query } = switcherItems();
  const count = list.length + (canCreate ? 1 : 0);
  local.index = Math.max(0, Math.min(count - 1, local.index ?? 0));
  const rows = list.map((f, i) => {
    const shown = mode === 'folder' ? (f.path || '/') : f.path.replace(/\.md$/i, '');
    const name = mode === 'folder' ? shown : basename(shown);
    const folder = mode === 'folder' ? '' : dirname(f.path);
    const offset = shown.length - name.length;
    const namePos = (f.positions ?? []).filter((k) => k >= offset).map((k) => k - offset);
    return `<button class="switch-row ${i === local.index ? 'active' : ''}" data-action="switch-pick" data-value="${i}" title="${esc(f.path || '/')}">
      ${icon(mode === 'folder' ? 'folder' : fileIcon(f.path))}
      <span class="switch-name">${marked(name, namePos)}${f.alias ? `<span class="switch-alias">${icon('arrowRight')}${esc(f.alias)}</span>` : ''}</span>
      <span class="switch-path">${esc(folder)}</span>
    </button>`;
  });
  if (canCreate) {
    rows.push(`<button class="switch-row create ${list.length === local.index ? 'active' : ''}" data-action="switch-pick" data-value="${list.length}" title="${esc(t('switcher.create', { name: query.trim() }))}">
      ${icon('noteNew')}<span class="switch-name">${esc(t('switcher.create', { name: query.trim() }))}</span><span class="switch-path">Shift+Enter</span></button>`);
  }
  const titles = { open: t('switcher.title'), link: t('switcher.linkTitle'), folder: t('switcher.folderTitle'), pick: p.title ?? t('switcher.pickTitle'), merge: t('switcher.mergeTitle') };
  const glyph = { open: 'switcher', link: 'wikilink', folder: 'move', pick: 'file', merge: 'merge' }[mode] ?? 'switcher';
  draw({
    glyph, title: p.title ?? titles[mode],
    body: `<div class="switcher">
      <label class="switch-search">${icon('search')}<input type="text" data-n-query value="${esc(query)}" placeholder="${esc(p.placeholder ?? t(mode === 'folder' ? 'switcher.folderPlaceholder' : 'switcher.placeholder'))}" aria-label="${esc(t('switcher.placeholder'))}" spellcheck="false" autocomplete="off" /></label>
      <div class="switch-list" role="listbox">${rows.join('') || `<div class="switch-empty">${icon('info')}<span>${esc(t('switcher.empty'))}</span></div>`}</div>
    </div>`,
    foot: `<span class="key-hints">${[['↑↓', t('switcher.hintMove')], ['Enter', t('switcher.hintOpen')], ...(mode === 'open' ? [['Ctrl+Enter', t('switcher.hintTab')], ['Shift+Enter', t('switcher.hintCreate')]] : []), ['Esc', t('switcher.hintClose')]].map(([k, l]) => `<span><kbd>${esc(k)}</kbd>${esc(l)}</span>`).join('')}</span>`,
  }, '[data-n-query]');
}

function pickSwitcher(index, event = {}) {
  const p = P();
  const mode = p.mode ?? 'open';
  const { list, canCreate, query } = switcherItems();
  const newTab = Boolean(event.ctrlKey || event.metaKey);
  if (event.shiftKey && canCreate) return A.close({ create: query.trim(), newTab, mode });
  if (index < list.length) return A.close({ path: list[index].path, newTab, mode });
  if (canCreate && index === list.length) return A.close({ create: query.trim(), newTab, mode });
  return undefined;
}

// ───────────────────────── command palette

function paletteItems() {
  const enabled = new Set(P().enabled ?? []);
  const keys = effectiveKeys(catalog(), s().hotkeys);
  const all = catalog().filter((c) => !enabled.size || enabled.has(c.id));
  const query = local.query ?? '';
  let recent = [];
  try { recent = JSON.parse(globalThis.localStorage?.getItem(PALETTE_RECENT) ?? '[]'); } catch { /* none */ }
  let list;
  if (!query.trim()) {
    const order = new Map(recent.map((id, i) => [id, i]));
    list = [...all].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || a.label.localeCompare(b.label)).map((c) => ({ ...c, positions: [], recent: order.has(c.id) }));
  } else {
    list = all.map((c) => ({ ...c, ...fuzzy(query, c.label) })).filter((c) => c.score >= 0).sort((a, b) => b.score - a.score);
  }
  return list.map((c) => ({ ...c, shortcut: keys[c.id] ?? '' }));
}

function renderPalette() {
  const list = paletteItems();
  local.index = Math.max(0, Math.min(list.length - 1, local.index ?? 0));
  A.state.pager.palette = Math.floor(local.index / MAX_ROWS);
  const [shown, pagerNow, first] = A.paged('palette', list, MAX_ROWS);
  draw({
    glyph: 'commandPalette', title: t('palette.title'),
    body: `<div class="switcher palette">
      <label class="switch-search">${icon('search')}<input type="text" data-n-query value="${esc(local.query ?? '')}" placeholder="${esc(t('palette.placeholder'))}" aria-label="${esc(t('palette.placeholder'))}" spellcheck="false" autocomplete="off" /></label>
      <div class="switch-list" role="listbox">${shown.map((c, i) => `<button class="switch-row ${first + i === local.index ? 'active' : ''}" data-action="palette-pick" data-value="${first + i}" title="${esc(c.label)}">
        ${icon(c.icon || 'commandPalette')}<span class="switch-name">${marked(c.label, c.positions)}${c.recent && !local.query ? `<span class="switch-tag">${esc(t('palette.recent'))}</span>` : ''}</span>
        <span class="switch-path">${c.shortcut ? `<kbd>${esc(displayKey(c.shortcut))}</kbd>` : ''}</span>
      </button>`).join('') || `<div class="switch-empty">${icon('info')}<span>${esc(t('palette.empty'))}</span></div>`}</div>
    </div>`,
    foot: `<span class="key-hints">${[['↑↓', t('switcher.hintMove')], ['Enter', t('palette.hintRun')], ['Esc', t('switcher.hintClose')]].map(([k, l]) => `<span><kbd>${esc(k)}</kbd>${esc(l)}</span>`).join('')}</span><span class="grow"></span>${pagerNow}${A.button('open-hotkeys', t('hotkeys.edit'), 'hotkeys', 'small')}`,
  }, '[data-n-query]');
}

function pickPalette(index) {
  const item = paletteItems()[index];
  if (!item) return undefined;
  try {
    const recent = JSON.parse(globalThis.localStorage?.getItem(PALETTE_RECENT) ?? '[]').filter((id) => id !== item.id);
    globalThis.localStorage?.setItem(PALETTE_RECENT, JSON.stringify([item.id, ...recent].slice(0, 12)));
  } catch { /* ignore */ }
  return A.close({ command: item.id });
}

// ───────────────────────── file recovery

function renderRecovery() {
  const p = P();
  const notes = p.notes ?? [];
  if (local.path === undefined) {
    local.path = p.path && notes.some((n) => n.path === p.path) ? p.path : notes[0]?.path ?? null;
    if (local.path) A.action('recovery-list', { path: local.path });
  }
  const filter = (local.query ?? '').toLowerCase();
  const shownNotes = notes.filter((n) => !filter || n.path.toLowerCase().includes(filter));
  const [noteRows, notePager] = A.paged('recoveryNotes', shownNotes, 12);
  const snaps = local.snapshots?.path === local.path ? local.snapshots.list : null;
  const [snapRows, snapPager] = A.paged('recoverySnaps', snaps ?? [], 12);
  const when = (time) => new Date(time).toLocaleString(A.L() === 'ko' ? 'ko-KR' : 'en-US');
  const text = local.text?.path === local.path && local.text.time === local.time ? local.text.text : null;
  draw({
    glyph: 'recovery', title: t('recovery.title'),
    body: `<div class="recovery">
      <section class="recovery-notes">
        <label class="switch-search small">${icon('search')}<input type="text" data-n-query value="${esc(local.query ?? '')}" placeholder="${esc(t('recovery.filter'))}" aria-label="${esc(t('recovery.filter'))}" /></label>
        <div class="recovery-list">${noteRows.map((n) => `<button class="list-row ${n.path === local.path ? 'active' : ''}" data-action="recovery-note" data-value="${esc(n.path)}" title="${esc(n.path)}">${icon(fileIcon(n.path))}<span class="grow ellipsis">${esc(n.path)}</span><span class="badge">${n.count}</span></button>`).join('') || `<div class="muted pad">${esc(t('recovery.none'))}</div>`}</div>
        ${notePager}
      </section>
      <section class="recovery-snaps">
        <h3>${icon('history')}<span>${esc(t('recovery.snapshots'))}</span></h3>
        <div class="recovery-list">${snaps ? snapRows.map((x) => `<button class="list-row ${x.time === local.time ? 'active' : ''}" data-action="recovery-snap" data-value="${x.time}" title="${esc(when(x.time))}">${icon('clock')}<span class="grow">${esc(when(x.time))}</span><span class="muted">${esc(formatSize(x.size))}</span></button>`).join('') || `<div class="muted pad">${esc(t('recovery.noSnapshots'))}</div>` : `<div class="muted pad">${esc(t('common.loading'))}</div>`}</div>
        ${snapPager}
      </section>
      <section class="recovery-preview">
        <h3>${icon('eye')}<span>${esc(local.time ? when(local.time) : t('recovery.preview'))}</span></h3>
        <pre class="recovery-text">${text != null ? esc(text) : `<span class="muted">${esc(t('recovery.pick'))}</span>`}</pre>
      </section>
    </div>`,
    foot: `${A.button('recovery-clear', t('recovery.clear'), 'trash', 'danger', '', local.path ? '' : 'disabled')}<span class="muted">${esc(t('recovery.hint', { minutes: s().recoveryMinutes, days: s().recoveryDays }))}</span><span class="grow"></span>
      ${A.button('recovery-copy', t('recovery.copy'), 'copy', '', '', text != null ? '' : 'disabled')}
      ${A.button('recovery-restore', t('recovery.restore'), 'refresh', 'primary', '', text != null ? '' : 'disabled')}`,
  });
}

const formatSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes ?? 0} B`);

// ───────────────────────── templates

function renderTemplates() {
  const p = P();
  const query = local.query ?? '';
  const list = (p.templates ?? []).map((path) => ({ path, ...fuzzy(query, stem(path)) })).filter((x) => x.score >= 0).sort((a, b) => (query ? b.score - a.score : a.path.localeCompare(b.path)));
  local.index = Math.max(0, Math.min(list.length - 1, local.index ?? 0));
  const [shown, pager, first] = A.paged('templates', list, 8);
  draw({
    glyph: 'templates', title: t('templates.title'),
    body: `<div class="switcher">
      <label class="switch-search">${icon('search')}<input type="text" data-n-query value="${esc(query)}" placeholder="${esc(t('templates.placeholder'))}" aria-label="${esc(t('templates.placeholder'))}" /></label>
      <div class="switch-list">${shown.map((x, i) => `<button class="switch-row ${first + i === local.index ? 'active' : ''}" data-action="template-pick" data-value="${esc(x.path)}" title="${esc(x.path)}">${icon('templates')}<span class="switch-name">${marked(stem(x.path), x.positions)}</span><span class="switch-path">${esc(dirname(x.path))}</span></button>`).join('')
        || `<div class="switch-empty">${icon('info')}<span>${esc(t('templates.none', { folder: p.folder || s().templatesFolder }))}</span></div>`}</div>
    </div>`,
    foot: `${A.button('template-folder', t('templates.settings'), 'gear', 'small')}<span class="grow"></span>${pager}${A.button('close', t('common.cancel'), 'close')}`,
  }, '[data-n-query]');
}

// ───────────────────────── icon picker (an icon or emoji for a file, folder or bookmark of the left panel)

const ICON_RECENT = 'mymdshare.icons.recent';
const recentIcons = () => { try { const list = JSON.parse(globalThis.localStorage?.getItem(ICON_RECENT) ?? '[]'); return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []; } catch { return []; } };
let iconCats = null;

/** The choices of a category id ('recent', 'icon:files', 'icon:all', 'emoji:food') or of a search. */
function pickerItems(cat, query) {
  iconCats ??= iconCategories();
  const q = query.trim().toLowerCase();
  if (q) {
    const icons = Object.values(iconCats).flat().filter((name) => name.toLowerCase().includes(q) || t(`icons.cat.${ICON_CATEGORY_IDS.find((id) => iconCats[id].includes(name))}`).toLowerCase().includes(q)).map((n) => `icon:${n}`);
    const emoji = EMOJI_CATEGORY_IDS.filter((id) => t(`icons.emoji.${id}`).toLowerCase().includes(q) || id.includes(q)).flatMap((id) => EMOJI[id].map((e) => `emoji:${e}`));
    return [...icons, ...emoji];
  }
  if (cat === 'recent') return recentIcons();
  const [kind, id] = cat.split(':');
  if (kind === 'icon') return (id === 'all' ? Object.values(iconCats).flat() : iconCats[id] ?? []).map((n) => `icon:${n}`);
  return (EMOJI[id] ?? []).map((e) => `emoji:${e}`);
}

function renderIconPicker() {
  const p = P();
  iconCats ??= iconCategories();
  const recent = recentIcons();
  local.iconCat ??= recent.length ? 'recent' : 'icon:files';
  local.iconColor ??= p.current?.color ?? '';
  const query = local.query ?? '';
  const cat = local.iconCat;
  const color = local.iconColor;
  const item = (value) => {
    const [kind, ...rest] = value.split(':');
    const v = rest.join(':');
    const chosen = p.current && p.current.kind === kind && p.current.value === v ? ' active' : '';
    return `<button class="ip-item${chosen}" data-action="ip-pick" data-value="${esc(value)}" title="${esc(v)}" aria-label="${esc(v)}">${kind === 'icon' ? `<span class="ip-glyph">${tintedIcon(v, color)}</span>` : `<span class="ip-emoji">${esc(v)}</span>`}</button>`;
  };
  const items = pickerItems(cat, query);
  const catButton = (id, glyph, label, count) => `<button class="ip-cat${!query && cat === id ? ' active' : ''}" data-action="ip-cat" data-value="${esc(id)}" title="${esc(label)}">${glyph}<span>${esc(label)}</span><span class="count">${count}</span></button>`;
  const allIcons = Object.values(iconCats).flat().length;
  const cats = [
    catButton('recent', icon('history'), t('icons.recent'), recent.length),
    `<div class="ip-head">${icon('palette')}<span>${esc(t('icons.programIcons'))}</span></div>`,
    catButton('icon:all', icon('layers'), t('icons.cat.all'), allIcons),
    ...ICON_CATEGORY_IDS.filter((id) => iconCats[id].length).map((id) => catButton(`icon:${id}`, icon(iconCats[id][0]), t(`icons.cat.${id}`), iconCats[id].length)),
    `<div class="ip-head">${icon('star')}<span>${esc(t('icons.emojiTitle'))}</span></div>`,
    ...EMOJI_CATEGORY_IDS.map((id) => catButton(`emoji:${id}`, `<span class="ip-cat-emoji">${EMOJI[id][0]}</span>`, t(`icons.emoji.${id}`), EMOJI[id].length)),
  ].join('');
  const swatches = ICON_COLORS.map((c) => `<button class="ip-swatch${c === color ? ' active' : ''}" data-action="ip-color" data-value="${esc(c)}" title="${esc(c ? c : t('icons.defaultColor'))}" aria-label="${esc(c ? c : t('icons.defaultColor'))}" style="${c ? `--sw:${c}` : ''}">${c ? '' : icon('close', 'icon tiny')}</button>`).join('');
  const current = p.current ? (p.current.kind === 'icon' ? `<span class="ip-glyph">${tintedIcon(p.current.value, p.current.color)}</span>` : `<span class="ip-emoji">${esc(p.current.value)}</span>`) : `<span class="ip-glyph">${icon(p.fallback ?? 'note')}</span>`;
  draw({
    glyph: 'emojiTool', title: t('icons.title'),
    body: `<div class="ip-view">
      <nav class="ip-cats" aria-label="${esc(t('icons.categories'))}">${cats}</nav>
      <div class="ip-main">
        <div class="ip-top"><label class="switch-search">${icon('search')}<input type="text" data-n-query value="${esc(query)}" placeholder="${esc(t('icons.search'))}" aria-label="${esc(t('icons.search'))}" spellcheck="false" autocomplete="off" /></label>
          <span class="ip-colors" role="radiogroup" aria-label="${esc(t('icons.color'))}">${swatches}</span></div>
        <div class="ip-grid" data-ip-grid>${items.map(item).join('') || `<div class="switch-empty">${icon('info')}<span>${esc(t(cat === 'recent' && !query ? 'icons.noRecent' : 'icons.none'))}</span></div>`}</div>
      </div>
    </div>`,
    foot: `<span class="ip-current">${current}<span class="ip-name">${esc(p.title ?? '')}</span><span class="muted">${esc(t('icons.count', { n: items.length }))}</span></span><span class="grow"></span>
      ${A.button('ip-reset', t('icons.reset'), 'refresh')}${A.button('close', t('common.cancel'), 'close')}`,
  }, '[data-n-query]');
}

function pickIcon(value) {
  const [kind, ...rest] = value.split(':');
  const v = rest.join(':');
  try { globalThis.localStorage?.setItem(ICON_RECENT, JSON.stringify([value, ...recentIcons().filter((x) => x !== value)].slice(0, 48))); } catch { /* private mode */ }
  A.close({ pick: kind === 'icon' ? { kind, value: v, ...(local.iconColor ? { color: local.iconColor } : {}) } : { kind, value: v } });
}

// ───────────────────────── graph settings (applied live)

function graphSettings() {
  if (!local.graph) local.graph = normalizeGraphSettings(P().settings);
  return local.graph;
}

function changeGraph(patch) {
  local.graph = { ...graphSettings(), ...patch };
  A.action('graph-settings', { local: Boolean(P().local), settings: local.graph });
  renderGraph();
}

function renderGraph() {
  const g = graphSettings();
  const isLocal = Boolean(P().local);
  const sw = (key, label, glyph) => A.row(glyph, label, `<label class="switch-wrap" title="${esc(label)}"><input type="checkbox" data-n-graph="${key}" ${g[key] ? 'checked' : ''} aria-label="${esc(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  const num = (key, min, max, step, label, glyph, unit = '') => A.row(glyph, label, A.numberField(`graph:${key}`, g[key], min, max, step, unit, label));
  const tab = local.graphTab ?? 'filters';
  const pages = {
    filters: [
      A.row('search', t('graph.search'), `<input type="text" data-n-graph-text="search" value="${esc(g.search)}" placeholder="${esc(t('graph.searchHint'))}" />`),
      sw('showTags', t('graph.tags'), 'tagPane'),
      sw('showAttachments', t('graph.attachments'), 'attach'),
      sw('existingOnly', t('graph.existingOnly'), 'unresolved'),
      sw('showOrphans', t('graph.orphans'), 'orphan'),
      ...(isLocal ? [num('depth', 1, 5, 1, t('graph.depth'), 'graphLocal'), sw('localIncoming', t('graph.incoming'), 'backlinks'), sw('localOutgoing', t('graph.outgoing'), 'outgoing'), sw('localNeighbors', t('graph.neighbors'), 'graph')] : []),
    ],
    groups: [
      ...g.groups.map((group, i) => `<div class="row group-row"><input type="color" data-n-group-color="${i}" value="${esc(group.color)}" title="${esc(t('graph.groupColor'))}" /><input type="text" data-n-group-query="${i}" value="${esc(group.query)}" placeholder="${esc(t('graph.groupQuery'))}" /><button class="icon-button" data-action="graph-group-remove" data-value="${i}" title="${esc(t('common.delete'))}" aria-label="${esc(t('common.delete'))}">${icon('trash')}</button></div>`),
      `<div class="row">${A.button('graph-group-add', t('graph.groupAdd'), 'plus', 'small')}</div>`,
      `<div class="row"><span class="muted">${esc(t('graph.groupHint'))}</span></div>`,
    ],
    display: [
      sw('showArrows', t('graph.arrows'), 'arrowRight'),
      num('textFade', 0, 1, 0.1, t('graph.textFade'), 'font'),
      num('nodeSize', 0.2, 4, 0.2, t('graph.nodeSize'), 'graph'),
      num('linkThickness', 0.2, 5, 0.2, t('graph.linkThickness'), 'edgeTool'),
    ],
    forces: [
      num('centerForce', 0, 1, 0.05, t('graph.centerForce'), 'zoomFit'),
      num('repelForce', 0, 20, 1, t('graph.repelForce'), 'expandAll'),
      num('linkForce', 0, 1, 0.05, t('graph.linkForce'), 'wikilink'),
      num('linkDistance', 30, 500, 10, t('graph.linkDistance'), 'edgeTool'),
    ],
  };
  draw({
    glyph: isLocal ? 'graphLocal' : 'graph', title: t(isLocal ? 'graph.localSettings' : 'graph.settings'),
    tabs: A.tabsHtml([['filters', 'search', t('graph.filters')], ['groups', 'palette', t('graph.groups')], ['display', 'eye', t('graph.display')], ['forces', 'sparkles', t('graph.forces')]], tab, 'graph-tab'),
    body: `<div class="editor">${pages[tab].join('')}</div>`,
    foot: `${A.button('graph-reset', t('graph.reset'), 'refresh')}<span class="grow"></span>${A.button('graph-animate', t('graph.animate'), 'play')}${A.button('close', t('common.done'), 'check', 'primary')}`,
  });
}

// ───────────────────────── export (PDF, HTML, web site, Markdown)

const EXPORT_FORMATS = [['pdf', 'PDF', 'pdfExport'], ['html', 'HTML', 'share'], ['site', 'web', 'website'], ['md', 'Markdown', 'note']];

function renderExport() {
  const p = P();
  if (!local.export) {
    let saved = {};
    try { saved = JSON.parse(globalThis.localStorage?.getItem('mymdshare.export.v1') ?? '{}'); } catch { /* none */ }
    local.export = { format: 'pdf', paper: 'A4', margin: 'normal', scope: 'note', title: p.vaultName ?? '', showTitle: true, inlineImages: true, ...saved, ...(p.format ? { format: p.format } : {}) };
    if (!p.path && local.export.scope === 'note') local.export.scope = 'vault';
  }
  const x = local.export;
  const seg = (key, options) => A.segmented(key, options, x[key], 'data-n-export');
  const counts = p.counts ?? {};
  const scopes = [['note', t('export.scope.note'), 'note'], ['linked', t('export.scope.linked'), 'wikilink'], ['folder', t('export.scope.folder'), 'folder'], ['vault', t('export.scope.vault'), 'vault']].filter(([id]) => id === 'vault' || p.path);
  const rows = [
    A.row('share', t('export.format'), seg('format', EXPORT_FORMATS.map(([id, label, glyph]) => [id, id === 'site' ? t('export.site') : label, glyph]))),
    A.row('files', t('export.scope'), seg('scope', scopes)),
    A.row('info', '', `<span class="muted">${esc(t('export.count', { n: counts[x.scope] ?? 0 }))}</span>`),
  ];
  if (x.format === 'pdf') {
    rows.push(A.row('pageSetup', t('print.paper'), seg('paper', ['A4', 'Letter', 'A5', 'Legal'].map((v) => [v, v]))));
    rows.push(A.row('fitPage', t('print.margin'), seg('margin', ['none', 'narrow', 'normal', 'wide'].map((v) => [v, t(`print.margin.${v}`)]))));
  }
  if (x.format === 'site') rows.push(A.row('website', t('export.siteTitle'), `<input type="text" data-n-export-text="title" value="${esc(x.title)}" placeholder="${esc(p.vaultName ?? '')}" />`));
  if (x.format !== 'md') rows.push(A.row('heading', t('export.showTitle'), `<label class="switch-wrap"><input type="checkbox" data-n-export-toggle="showTitle" ${x.showTitle ? 'checked' : ''} /><span class="switch" aria-hidden="true"></span></label>`));
  if (x.format === 'html') rows.push(A.row('imageNote', t('export.inlineImages'), `<label class="switch-wrap"><input type="checkbox" data-n-export-toggle="inlineImages" ${x.inlineImages ? 'checked' : ''} /><span class="switch" aria-hidden="true"></span></label>`));
  rows.push(A.row('info', '', `<span class="muted">${esc(t(`export.hint.${x.format}`))}</span>`));
  draw({
    glyph: 'share', title: t('export.title'),
    body: `<div class="editor">${rows.join('')}</div>`,
    foot: `<span class="grow"></span>${A.button('close', t('common.cancel'), 'close')}${A.button('export-apply', t('export.run'), 'check', 'primary', '', counts[x.scope] ? '' : 'disabled')}`,
  });
}

function saveExport() {
  const { scope, ...rest } = local.export;
  void scope;
  try { globalThis.localStorage?.setItem('mymdshare.export.v1', JSON.stringify(rest)); } catch { /* ignore */ }
}

// ───────────────────────── shortcuts

function renderHotkeys() {
  const list = catalog();
  const keys = effectiveKeys(list, s().hotkeys);
  const clash = conflicts(keys);
  const query = (local.query ?? '').toLowerCase();
  const shown = list.filter((c) => !query || c.label.toLowerCase().includes(query) || (keys[c.id] ?? '').toLowerCase().includes(query))
    .filter((c) => !local.onlyChanged || Object.hasOwn(s().hotkeys ?? {}, c.id));
  const [items, pager] = A.paged('hotkeys', shown, 11);
  const own = s().hotkeys ?? {};
  draw({
    glyph: 'hotkeys', title: t('hotkeys.title'),
    body: `<div class="hotkeys">
      <div class="hotkeys-top"><label class="switch-search small">${icon('search')}<input type="text" data-n-query value="${esc(local.query ?? '')}" placeholder="${esc(t('hotkeys.filter'))}" aria-label="${esc(t('hotkeys.filter'))}" /></label>
        <label class="check-label"><input type="checkbox" data-n-only-changed ${local.onlyChanged ? 'checked' : ''} /><span>${esc(t('hotkeys.onlyChanged'))}</span></label></div>
      <div class="hotkey-list">${items.map((c) => {
        const key = keys[c.id];
        const recording = local.recording === c.id;
        const changed = Object.hasOwn(own, c.id);
        return `<div class="hotkey-row ${recording ? 'recording' : ''}" title="${esc(c.label)}">
          ${icon(c.icon || 'commandPalette')}<span class="grow ellipsis">${esc(c.label)}</span>
          <span class="hotkey-key ${key && clash.has(key) ? 'clash' : ''}" title="${esc(key && clash.has(key) ? t('hotkeys.clash') : '')}">${recording ? esc(t('hotkeys.press')) : key ? `<kbd>${esc(displayKey(key))}</kbd>` : `<span class="muted">${esc(t('hotkeys.none'))}</span>`}</span>
          <button class="icon-button" data-action="hotkey-record" data-value="${esc(c.id)}" title="${esc(t('hotkeys.set'))}" aria-label="${esc(t('hotkeys.set'))}">${icon('keyboard')}</button>
          <button class="icon-button" data-action="hotkey-clear" data-value="${esc(c.id)}" title="${esc(t('hotkeys.remove'))}" aria-label="${esc(t('hotkeys.remove'))}" ${key ? '' : 'disabled'}>${icon('close')}</button>
          <button class="icon-button" data-action="hotkey-reset" data-value="${esc(c.id)}" title="${esc(t('hotkeys.reset'))}" aria-label="${esc(t('hotkeys.reset'))}" ${changed ? '' : 'disabled'}>${icon('refresh')}</button>
        </div>`;
      }).join('') || `<div class="muted pad">${esc(t('hotkeys.empty'))}</div>`}</div>
    </div>`,
    foot: `${A.button('hotkey-reset-all', t('hotkeys.resetAll'), 'refresh', '', '', Object.keys(own).length ? '' : 'disabled')}<span class="muted">${esc(clash.size ? t('hotkeys.clashes', { n: clash.size }) : '')}</span><span class="grow"></span>${pager}${A.button('close', t('common.done'), 'check', 'primary')}`,
  }, local.recording ? null : '[data-n-query]');
}

function setHotkey(id, key) {
  const hotkeys = { ...(s().hotkeys ?? {}) };
  if (key === undefined) delete hotkeys[id]; else hotkeys[id] = key;
  local.recording = null;
  A.update({ hotkeys });
}

// ───────────────────────── vaults

function renderVaults() {
  const p = P();
  const vaults = local.vaults ?? p.vaults ?? [];
  local.vaults = vaults;
  const kinds = { desktop: ['folder', t('vaults.kind.desktop')], folder: ['folder', t('vaults.kind.folder')], browser: ['globe', t('vaults.kind.browser')] };
  const [items, pager] = A.paged('vaults', vaults, 8);
  const when = (time) => (time ? new Date(time).toLocaleString(A.L() === 'ko' ? 'ko-KR' : 'en-US') : '');
  draw({
    glyph: 'vaultSwitch', title: t('vaults.title'),
    body: `<div class="vaults">
      <div class="vault-list">${items.map((v) => `<div class="vault-row ${v.id === p.current ? 'current' : ''}" title="${esc(v.path || v.name)}">
        ${icon(kinds[v.kind]?.[0] ?? 'vault')}
        <span class="grow vault-text"><b class="ellipsis">${esc(v.name)}</b><span class="muted ellipsis">${esc(v.path || kinds[v.kind]?.[1] || '')}${v.opened ? ` · ${esc(when(v.opened))}` : ''}</span></span>
        ${v.id === p.current ? `<span class="badge">${esc(t('vaults.current'))}</span>` : A.button('vault-open', t('vaults.open'), 'vault', 'small', v.id)}
        <button class="icon-button" data-action="vault-forget" data-value="${esc(v.id)}" title="${esc(t('vaults.forget'))}" aria-label="${esc(t('vaults.forget'))}" ${v.id === p.current ? 'disabled' : ''}>${icon('close')}</button>
      </div>`).join('') || `<div class="muted pad">${esc(t('vaults.none'))}</div>`}</div>
      ${pager}
      <section class="vault-new">
        <h3>${icon('plus')}<span>${esc(t('vaults.create'))}</span></h3>
        ${A.row('edit', t('vaults.name'), `<input type="text" data-n-vault-name value="${esc(local.name ?? '')}" placeholder="${esc(t('vaults.namePlaceholder'))}" />`)}
        ${p.web ? A.row('globe', t('vaults.where'), A.segmented('where', [['browser', t('vaults.kind.browser'), 'globe'], ...(p.folderAccess ? [['folder', t('vaults.kind.folder'), 'folder']] : [])], local.where ?? 'browser', 'data-n-vault-where')) : ''}
      </section>
    </div>`,
    foot: `${A.button('vault-open-folder', t('vaults.openFolder'), 'folder')}${A.button('vault-sample', t('vaults.sample'), 'sample')}<span class="grow"></span>${A.button('vault-create', t('vaults.createButton'), 'plus', 'primary', '', (local.name ?? '').trim() ? '' : 'disabled')}`,
  });
}

// ───────────────────────── print (the note as it reads, on paper)

// Paper sizes in millimetres (portrait). "custom" takes customWidth × customHeight.
export const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
export const MARGINS = { none: 0, narrow: 8, normal: 16, wide: 25 };
const PAGE_NUMBERS = ['none', 'bottomCenter', 'bottomRight', 'topRight'];
export const PRINT_DEFAULTS = {
  paper: 'A4', orientation: 'portrait', margin: 'normal', scale: 100, showTitle: true, printer: '', copies: 1,
  customWidth: 210, customHeight: 297, marginTop: 16, marginBottom: 16, marginLeft: 16, marginRight: 16,
  header: '', footer: '', pageNumbers: 'bottomCenter', pageFormat: 'nOfM', fontSize: 11,
  pageRange: '', color: 'color', duplex: 'none', perSheet: 1, collate: true,
  backgrounds: true, linkUrls: false, avoidBreaks: true, breakNotes: true,
};

/** "1-3, 5" → the same, cleaned; '' (all pages) when it does not parse. */
export function cleanPageRange(text) {
  const parts = String(text ?? '').split(/[,;\s]+/).filter(Boolean);
  const ok = parts.every((part) => /^\d+(-\d+)?$/.test(part) && part.split('-').every((n) => Number(n) >= 1) && (!part.includes('-') || Number(part.split('-')[0]) <= Number(part.split('-')[1])));
  return ok ? parts.join(',') : '';
}

/** Validated print options, as kept in localStorage. */
export function normalizePrint(o) {
  const n = { ...PRINT_DEFAULTS, ...o };
  const num = (v, min, max, d) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : d);
  if (n.paper !== 'custom' && !PAPERS[n.paper]) n.paper = 'A4';
  if (!['portrait', 'landscape'].includes(n.orientation)) n.orientation = 'portrait';
  if (n.margin !== 'custom' && !(n.margin in MARGINS)) n.margin = 'normal';
  if (!PAGE_NUMBERS.includes(n.pageNumbers)) n.pageNumbers = 'bottomCenter';
  if (!['n', 'nOfM'].includes(n.pageFormat)) n.pageFormat = 'nOfM';
  if (!['color', 'gray'].includes(n.color)) n.color = 'color';
  if (!['none', 'long', 'short'].includes(n.duplex)) n.duplex = 'none';
  n.perSheet = [1, 2, 4, 6, 9, 16].includes(Number(n.perSheet)) ? Number(n.perSheet) : 1;
  n.scale = num(n.scale, 25, 400, 100);
  n.copies = num(n.copies, 1, 99, 1);
  n.fontSize = num(n.fontSize, 6, 24, 11);
  n.customWidth = num(n.customWidth, 50, 1000, 210);
  n.customHeight = num(n.customHeight, 50, 1000, 297);
  for (const side of ['marginTop', 'marginBottom', 'marginLeft', 'marginRight']) n[side] = num(n[side], 0, 80, 16);
  n.pageRange = cleanPageRange(n.pageRange);
  n.header = String(n.header ?? '').slice(0, 200);
  n.footer = String(n.footer ?? '').slice(0, 200);
  return n;
}

function printSetup() {
  if (!local.print) {
    let saved = {};
    try { saved = JSON.parse(globalThis.localStorage?.getItem(PRINT_KEY) ?? '{}'); } catch { /* none */ }
    local.print = normalizePrint(saved);
  }
  return local.print;
}

function changePrint(patch) {
  local.print = normalizePrint({ ...printSetup(), ...patch });
  try { globalThis.localStorage?.setItem(PRINT_KEY, JSON.stringify(local.print)); } catch { /* ignore */ }
  renderPrint();
}

/** The sheet in millimetres, turned for landscape. */
export function paperSize(o) {
  const [w, h] = o.paper === 'custom' ? [o.customWidth, o.customHeight] : PAPERS[o.paper] ?? PAPERS.A4;
  return o.orientation === 'landscape' ? { width: h, height: w } : { width: w, height: h };
}

/** Top, right, bottom and left margins in millimetres. */
export function marginsOf(o) {
  if (o.margin === 'custom') return [o.marginTop, o.marginRight, o.marginBottom, o.marginLeft];
  const m = MARGINS[o.margin] ?? 16;
  return [m, m, m, m];
}

function paperMm() { return paperSize(printSetup()); }

/** A header or footer text as a CSS content value: {page} and {pages} become counters, the rest is filled in. */
export function contentValue(text, fill) {
  const parts = [];
  let rest = String(text ?? '');
  const pattern = /\{(page|pages|title|date|time)\}/g;
  let last = 0;
  for (const m of rest.matchAll(pattern)) {
    if (m.index > last) parts.push(JSON.stringify(rest.slice(last, m.index)));
    parts.push(m[1] === 'page' ? 'counter(page)' : m[1] === 'pages' ? 'counter(pages)' : JSON.stringify(fill[m[1]] ?? ''));
    last = m.index + m[0].length;
  }
  if (last < rest.length) parts.push(JSON.stringify(rest.slice(last)));
  return parts.join(' ') || '""';
}

/** The @page rule and the sheet CSS of the options (also used by the tests). */
export function pageCss(o, fill = {}) {
  const paper = paperSize(o);
  const [top, right, bottom, left] = marginsOf(o);
  const boxes = [];
  const box = (where, value) => boxes.push(`@${where} { content: ${value}; font: 9pt/1.2 system-ui, sans-serif; color: #555; }`);
  if (o.header) box('top-center', contentValue(o.header, fill));
  if (o.footer) box('bottom-left', contentValue(o.footer, fill));
  const number = o.pageFormat === 'nOfM' ? 'counter(page) " / " counter(pages)' : 'counter(page)';
  if (o.pageNumbers === 'bottomCenter') box('bottom-center', number);
  if (o.pageNumbers === 'bottomRight') box('bottom-right', number);
  if (o.pageNumbers === 'topRight') box('top-right', number);
  const sheet = [
    `.print-body { --editor-font-size: ${o.fontSize}pt; font-size: ${o.fontSize}pt; }`,
    o.color === 'gray' ? '.print-sheet, .note-paper { filter: grayscale(1); }' : '',
    o.backgrounds ? '.print-sheet, .note-paper { -webkit-print-color-adjust: exact; print-color-adjust: exact; }' : '.print-body pre, .print-body code, .print-body .callout, .print-body table th, .print-body mark { background: none !important; }',
    o.linkUrls ? '.print-body a[href^="http"]::after { content: " (" attr(href) ")"; font-size: 0.85em; color: #555; word-break: break-all; }' : '',
    o.avoidBreaks ? '.print-body pre, .print-body table, .print-body img, .print-body svg, .print-body .callout, .print-body blockquote, .print-body figure { break-inside: avoid; }' : '',
    o.breakNotes ? '' : '.print-body .page-break { break-after: auto !important; }',
  ].filter(Boolean).join('\n');
  return `@page { size: ${paper.width}mm ${paper.height}mm; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; ${boxes.join(' ')} }\n${sheet}`;
}

/** The text a header or footer shows on page n of m in the preview. */
function previewText(text, fill, n, m) {
  return String(text ?? '').replace(/\{(page|pages|title|date|time)\}/g, (_, k) => (k === 'page' ? String(n) : k === 'pages' ? String(m) : fill[k] ?? ''));
}

function renderPrint() {
  const p = P();
  const o = printSetup();
  if (!local.printers) {
    local.printers = { printers: [], defaultPrinter: '' };
    native.listPrinters?.().then((list) => { local.printers = list; if (list.printers.length) renderPrint(); }).catch(() => {});
  }
  const { printers, defaultPrinter } = local.printers;
  const paper = paperMm();
  const [mt, mr, mb, ml] = marginsOf(o);
  const now = new Date();
  const fill = { title: p.title ?? '', date: now.toLocaleDateString(), time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
  const section = (glyph, title, rows, id) => `<section class="print-section" data-print-section="${id}"><h3>${icon(glyph)}<span>${esc(title)}</span></h3>${rows.filter(Boolean).join('')}</section>`;
  const toggle = (key, glyph, label) => A.row(glyph, label, `<label class="switch-wrap"><input type="checkbox" data-n-print-toggle="${key}" ${o[key] ? 'checked' : ''} aria-label="${esc(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  const text = (key, glyph, label, placeholder) => A.row(glyph, label, `<input type="text" data-n-print="${key}" value="${esc(o[key])}" placeholder="${esc(placeholder)}" spellcheck="false" aria-label="${esc(label)}" />`);
  const sideField = (key, label) => `<span class="print-side"><span>${esc(label)}</span>${A.numberField(`print:${key}`, o[key], 0, 80, 1, 'mm', label)}</span>`;
  const direct = printers.length > 0;
  const content = `${o.showTitle && p.title ? `<h1 class="print-title">${esc(p.title)}</h1>` : ''}${p.html ?? ''}`;
  const zoom = o.scale / 100;
  const numberAt = (where) => (o.pageNumbers === where ? `<span class="pp-num" data-pp-num>${o.pageFormat === 'nOfM' ? '1 / 1' : '1'}</span>` : '');
  draw({
    glyph: 'print', title: t('print.title'),
    body: `<div class="print-view notes-print">
      <div class="print-options"><div class="print-column">
        ${section('print', t('print.printer'), [
          direct ? A.row('print', t('print.printer'), A.select('data-n-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(o.printer) ? o.printer : '', t('print.printer'))) : A.row('info', t('print.systemDialog'), '', t('print.systemDialog'), 'note-row'),
          direct ? A.row('copy', t('print.copies'), A.numberField('print:copies', o.copies, 1, 99, 1, '', t('print.copies'))) : '',
          direct ? text('pageRange', 'viewPages', t('print.pageRange'), t('print.pageRangeHint')) : '',
          direct ? A.row('duplicate', t('print.duplex'), A.segmented('duplex', ['none', 'long', 'short'].map((v) => [v, t(`print.duplex.${v}`)]), o.duplex, 'data-n-print-seg')) : '',
          direct ? A.row('layout', t('print.perSheet'), A.select('data-n-print', 'perSheet', [1, 2, 4, 6, 9, 16].map((n) => [String(n), t('print.perSheetN', { n }), 'layout']), String(o.perSheet), t('print.perSheet'))) : '',
          direct ? toggle('collate', 'layers', t('print.collate')) : '',
          A.row('palette', t('print.color'), A.segmented('color', [['color', t('print.color.color')], ['gray', t('print.color.gray')]], o.color, 'data-n-print-seg')),
        ], 'printer')}
        ${section('pageSetup', t('print.page'), [
          A.row('file', t('print.paper'), A.select('data-n-print', 'paper', [...Object.keys(PAPERS).map((k) => [k, `${k} (${PAPERS[k][0]} × ${PAPERS[k][1]} mm)`, 'file']), ['custom', t('print.paper.custom'), 'ruler']], o.paper, t('print.paper'))),
          o.paper === 'custom' ? `<div class="row print-sides">${sideField('customWidth', t('print.width'))}${sideField('customHeight', t('print.height'))}</div>` : '',
          A.row('pageSetup', t('print.orientation'), A.segmented('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], o.orientation, 'data-n-print-seg')),
          A.row('zoomFit', t('print.scale'), A.numberField('print:scale', o.scale, 25, 400, 5, '%', t('print.scale'))),
          A.row('fitPage', t('print.margin'), A.segmented('margin', [...Object.keys(MARGINS), 'custom'].map((k) => [k, t(`print.margin.${k}`)]), o.margin, 'data-n-print-seg')),
          o.margin === 'custom' ? `<div class="row print-sides">${sideField('marginTop', t('print.top'))}${sideField('marginBottom', t('print.bottom'))}${sideField('marginLeft', t('print.left'))}${sideField('marginRight', t('print.right'))}</div>` : '',
        ], 'page')}
        ${section('titleBlock', t('print.headerFooter'), [
          text('header', 'valignTop', t('print.header'), t('print.headerHint')),
          text('footer', 'valignBottom', t('print.footer'), t('print.headerHint')),
          A.row('list', t('print.pageNumbers'), A.select('data-n-print', 'pageNumbers', PAGE_NUMBERS.map((v) => [v, t(`print.pageNumbers.${v}`), 'list']), o.pageNumbers, t('print.pageNumbers'))),
          o.pageNumbers === 'none' ? '' : A.row('percent', t('print.pageFormat'), A.segmented('pageFormat', [['n', '1'], ['nOfM', '1 / 3']], o.pageFormat, 'data-n-print-seg')),
          `<div class="row note-row print-tokens"><span class="row-label">${icon('info')}<span>${esc(t('print.tokens'))}</span></span></div>`,
        ], 'header')}
        ${section('font', t('print.content'), [
          A.row('font', t('print.fontSize'), A.numberField('print:fontSize', o.fontSize, 6, 24, 1, 'pt', t('print.fontSize'))),
          toggle('showTitle', 'heading', t('print.showTitle')),
          p.count > 1 ? toggle('breakNotes', 'pageBreaks', t('print.breakNotes')) : '',
          toggle('avoidBreaks', 'pageBreaks', t('print.avoidBreaks')),
          toggle('backgrounds', 'pageBg', t('print.backgrounds')),
          toggle('linkUrls', 'hyperlink', t('print.linkUrls')),
        ], 'content')}
      </div></div>
      <div class="print-preview note-preview" id="print-preview">
        <div class="note-paper" style="--paper-w:${paper.width}mm;--paper-h:${paper.height}mm;--paper-m:${mt}mm ${mr}mm ${mb}mm ${ml}mm;--pm-top:${mt}mm;--pm-bottom:${mb}mm;--pm-left:${ml}mm;--pm-right:${mr}mm;--print-zoom:${zoom}">
          <div class="pp-head">${o.header ? `<span class="pp-center">${esc(previewText(o.header, fill, 1, 1))}</span>` : ''}${numberAt('topRight') ? `<span class="pp-right">${numberAt('topRight')}</span>` : ''}</div>
          <div class="markdown-body print-body">${content}</div>
          <div class="pp-foot">${o.footer ? `<span class="pp-left">${esc(previewText(o.footer, fill, 1, 1))}</span>` : ''}${numberAt('bottomCenter') ? `<span class="pp-center">${numberAt('bottomCenter')}</span>` : ''}${numberAt('bottomRight') ? `<span class="pp-right">${numberAt('bottomRight')}</span>` : ''}</div>
        </div>
      </div>
    </div>
    <div class="print-sheet notes-sheet" aria-hidden="true"><div class="markdown-body print-body" style="zoom:${zoom}">${content}</div></div>`,
    foot: `<span class="muted" data-print-summary>${esc(p.count > 1 ? t('print.notes', { n: p.count }) : p.title ?? '')}</span><span class="grow"></span>
      ${A.button('print-reset', t('print.reset'), 'refresh')}
      ${A.button('close', t('common.cancel'), 'close')}
      <button class="button primary" data-action="print-run" title="${esc(t('print.print'))}">${icon('print')}<span>${esc(t('print.print'))}</span></button>`,
  });
  let style = document.querySelector('#page-style');
  if (!style) { style = document.createElement('style'); style.id = 'page-style'; document.head.append(style); }
  style.textContent = `${pageCss(o, fill)}${p.css ? `\n${p.css}` : ''}`;
  fitPrintPreview();
}

/** About how many pages the preview's content fills. */
function previewPages() {
  const sheet = A.root.querySelector('#print-preview .note-paper');
  const body = sheet?.querySelector('.print-body');
  if (!body) return 1;
  const o = printSetup();
  const [mt, , mb] = marginsOf(o);
  const mm = 96 / 25.4;
  const usable = (paperMm().height - mt - mb) * mm;
  return Math.max(1, Math.ceil((body.getBoundingClientRect().height / (sheet.getBoundingClientRect().height / sheet.offsetHeight || 1)) / Math.max(usable, 40)));
}

function fitPrintPreview() {
  const area = A.root.querySelector('#print-preview');
  const sheet = area?.querySelector('.note-paper');
  if (!sheet) return;
  // The paper at the width of the preview area (less a margin), as tall as its content.
  const mm = 96 / 25.4;
  const w = paperMm().width * mm;
  const scale = Math.min(1, (area.clientWidth - 32) / w);
  sheet.style.transform = `scale(${scale})`;
  sheet.style.marginBottom = `${-(1 - scale) * sheet.offsetHeight}px`;
  const pages = previewPages();
  const o = printSetup();
  for (const num of sheet.querySelectorAll('[data-pp-num]')) num.textContent = o.pageFormat === 'nOfM' ? `1 / ${pages}` : '1';
  const summary = A.root.querySelector('[data-print-summary]');
  if (summary) summary.textContent = `${P().count > 1 ? t('print.notes', { n: P().count }) : P().title ?? ''} · ${t('print.pagesAbout', { n: pages })}`;
}

async function doPrint() {
  try {
    const o = printSetup();
    const paper = paperMm();
    const printers = local.printers?.printers ?? [];
    const job = {
      printer: printers.includes(o.printer) ? o.printer : '', copies: o.copies ?? 1, widthMm: paper.width, heightMm: paper.height,
      pageRanges: o.pageRange, pagesPerSide: o.perSheet, grayscale: o.color === 'gray', duplex: o.duplex, collate: o.collate !== false,
    };
    if (window.__mymdsharePrintHook) window.__mymdsharePrintHook(job);
    else if (printers.length) await native.printDirect(job);
    else await native.printWindow();
    A.action('printed');
  } catch (error) {
    A.action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print' });
  }
}

// ───────────────────────── settings pages

const textSetting = (key, placeholder = '') => `<input type="text" data-setting-text="${key}" value="${esc(s()[key] ?? '')}" placeholder="${esc(placeholder)}" spellcheck="false" />`;

function settingsEditor() {
  const sel = (key, values, prefix) => A.segmented(key, values.map((v) => [v, t(`${prefix}.${v}`)]), s()[key]);
  return [
    A.row('livePreview', t('settings.noteMode'), sel('noteMode', NOTE_MODES, 'mode')),
    A.row('codeInline', t('settings.markdownBar'), sel('markdownBar', ['full', 'icons', 'off'], 'mdbar')),
    A.toggle('readableLineLength', t('settings.readableLineLength'), 'readableWidth'),
    A.toggle('showInlineTitle', t('settings.showInlineTitle'), 'heading'),
    A.toggle('showLineNumbers', t('settings.showLineNumbers'), 'lineNumbers'),
    A.toggle('showIndentGuides', t('settings.showIndentGuides'), 'bulleted'),
    A.toggle('spellcheck', t('settings.spellcheck'), 'spellcheck'),
    A.toggle('foldHeading', t('settings.foldHeading'), 'fold'),
    A.toggle('foldIndent', t('settings.foldIndent'), 'fold'),
    A.toggle('autoPair', t('settings.autoPair'), 'codeInline'),
    A.toggle('smartLists', t('settings.smartLists'), 'numbered'),
    A.toggle('indentWithTabs', t('settings.indentWithTabs'), 'keyboard'),
    A.toggle('vimMode', t('settings.vimMode'), 'vimKeys'),
    A.toggle('backlinksInDocument', t('settings.backlinksInDocument'), 'backlinksDoc'),
    A.row('keyboard', t('settings.tabSize'), A.segmented('tabSize', TAB_SIZES.map((v) => [v, String(v)]), s().tabSize)),
    A.toggle('strictLineBreaks', t('settings.strictLineBreaks'), 'readingView'),
    A.row('properties', t('settings.propertyDisplay'), sel('propertyDisplay', PROPERTY_DISPLAY, 'settings.propertyDisplay')),
    A.row('font', t('settings.editorFontSize'), A.numberField('editorFontSize', s().editorFontSize, EDITOR_FONT_SIZE.min, EDITOR_FONT_SIZE.max, 1, 'px', t('settings.editorFontSize'))),
    A.row('lineNumbers', t('settings.lineHeight'), A.segmented('lineHeight', LINE_HEIGHTS.map((v) => [v, String(v)]), s().lineHeight)),
    A.row('font', t('settings.editorFont'), textSetting('editorFontFamily', t('settings.editorFontDefault'))),
  ].join('');
}

function settingsFiles() {
  const opts = (values, prefix) => values.map((v) => [v, t(`${prefix}.${v}`)]);
  const excluded = (s().excludedFiles ?? []).join(', ');
  return [
    A.row('noteNew', t('settings.newNoteLocation'), A.select('data-select', 'newNoteLocation', opts(NEW_NOTE_LOCATIONS, 'settings.location'), s().newNoteLocation, t('settings.newNoteLocation'))),
    s().newNoteLocation === 'folder' ? A.row('folder', t('settings.newNoteFolder'), textSetting('newNoteFolder', '/')) : '',
    A.row('attach', t('settings.attachmentLocation'), A.select('data-select', 'attachmentLocation', opts(ATTACHMENT_LOCATIONS, 'settings.attachLocation'), s().attachmentLocation, t('settings.attachmentLocation'))),
    s().attachmentLocation === 'folder' ? A.row('folder', t('settings.attachmentFolder'), textSetting('attachmentFolder', 'attachments')) : '',
    s().attachmentLocation === 'subfolder' ? A.row('folder', t('settings.attachmentSubfolder'), textSetting('attachmentSubfolder', 'attachments')) : '',
    A.row('wikilink', t('settings.linkFormat'), A.segmented('linkFormat', opts(LINK_FORMATS, 'settings.linkFormat'), s().linkFormat)),
    A.toggle('useWikiLinks', t('settings.useWikiLinks'), 'wikilink'),
    A.toggle('autoUpdateLinks', t('settings.autoUpdateLinks'), 'refresh'),
    A.row('trash', t('settings.deleteMode'), A.select('data-select', 'deleteMode', opts(DELETE_MODES, 'settings.deleteMode'), s().deleteMode, t('settings.deleteMode'))),
    A.toggle('showAllFiles', t('settings.showAllFiles'), 'files'),
    A.row('orphan', t('settings.excludedFiles'), `<input type="text" data-n-excluded value="${esc(excluded)}" placeholder="${esc(t('settings.excludedHint'))}" spellcheck="false" />`),
    A.row('recovery', t('settings.recoveryMinutes'), A.segmented('recoveryMinutes', RECOVERY_MINUTES.map((v) => [v, t('settings.minutes', { n: v })]), s().recoveryMinutes)),
    A.row('history', t('settings.recoveryDays'), A.segmented('recoveryDays', RECOVERY_DAYS.map((v) => [v, t('settings.days', { n: v })]), s().recoveryDays)),
    A.row('audioRecord', t('settings.audioFormat'), A.segmented('audioFormat', [['webm', 'WebM'], ['wav', 'WAV']], s().audioFormat)),
  ].join('');
}

function settingsPlugins() {
  const plugins = { ...CORE_PLUGINS, ...(s().plugins ?? {}) };
  return `<div class="plugin-grid">${Object.keys(CORE_PLUGINS).map((id) => `
    <label class="plugin-card ${plugins[id] ? 'on' : ''}" title="${esc(t(`plugin.${id}.desc`))}">
      <span class="plugin-icon">${icon(PLUGIN_ICONS[id] ?? 'puzzle')}</span>
      <span class="plugin-text"><b>${esc(t(`plugin.${id}`))}</b><span class="muted">${esc(t(`plugin.${id}.desc`))}</span></span>
      <span class="switch-wrap"><input type="checkbox" data-n-plugin="${id}" ${plugins[id] ? 'checked' : ''} aria-label="${esc(t(`plugin.${id}`))}" /><span class="switch" aria-hidden="true"></span></span>
    </label>`).join('')}</div>
    <h3 class="settings-group">${icon('globe')}<span>${esc(t('plugin.webViewer'))}</span></h3>${A.toggle('webLinksInApp', t('settings.webLinksInApp'), 'globe')}`;
}

function settingsDaily() {
  const now = new Date();
  const sample = (format) => { try { return formatDate(now, format || 'YYYY-MM-DD', A.L()); } catch { return '?'; } };
  const preview = (key) => `<span class="muted format-preview">${esc(t('settings.preview'))}: ${esc(sample(s()[key]))}</span>`;
  return [
    `<h3 class="settings-group">${icon('daily')}<span>${esc(t('plugin.dailyNotes'))}</span></h3>`,
    A.row('calendar', t('settings.dailyFormat'), `${textSetting('dailyFormat', 'YYYY-MM-DD')}${preview('dailyFormat')}`),
    A.row('folder', t('settings.dailyFolder'), textSetting('dailyFolder', '/')),
    A.row('templates', t('settings.dailyTemplate'), textSetting('dailyTemplate', 'Templates/Daily')),
    A.toggle('openDailyOnStart', t('settings.openDailyOnStart'), 'daily'),
    `<h3 class="settings-group">${icon('templates')}<span>${esc(t('plugin.templates'))}</span></h3>`,
    A.row('folder', t('settings.templatesFolder'), textSetting('templatesFolder', 'Templates')),
    A.row('insertDate', t('settings.templateDateFormat'), `${textSetting('templateDateFormat', 'YYYY-MM-DD')}${preview('templateDateFormat')}`),
    A.row('insertTime', t('settings.templateTimeFormat'), `${textSetting('templateTimeFormat', 'HH:mm')}${preview('templateTimeFormat')}`),
    `<h3 class="settings-group">${icon('unique')}<span>${esc(t('plugin.uniqueNote'))}</span></h3>`,
    A.row('unique', t('settings.uniquePrefix'), `${textSetting('uniquePrefix', 'YYYYMMDDHHmm')}${preview('uniquePrefix')}`),
    A.row('folder', t('settings.uniqueFolder'), textSetting('uniqueFolder', '/')),
    A.row('templates', t('settings.uniqueTemplate'), textSetting('uniqueTemplate', '')),
    A.row('info', '', `<span class="muted">${esc(t('settings.formatHelp'))}</span>`),
  ].join('');
}

/** CSS snippets: the user's own style rules, each switched on or off, applied to the main window. */
function settingsSnippets() {
  const list = s().cssSnippets ?? [];
  const cards = list.map((x, k) => `<div class="snippet-card${x.on ? ' on' : ''}">
    <div class="snippet-head">
      <label class="switch-wrap" title="${esc(t('snippets.on'))}"><input type="checkbox" data-n-snippet-on="${k}" ${x.on ? 'checked' : ''} aria-label="${esc(t('snippets.on'))}" /><span class="switch" aria-hidden="true"></span></label>
      <input type="text" class="snippet-name" data-n-snippet-name="${k}" value="${esc(x.name)}" aria-label="${esc(t('snippets.name'))}" spellcheck="false" />
      <button type="button" class="icon-button" data-action="snippet-delete" data-value="${k}" title="${esc(t('snippets.delete'))}" aria-label="${esc(t('snippets.delete'))}">${icon('trash')}</button>
    </div>
    <textarea class="snippet-css" data-n-snippet-css="${k}" spellcheck="false" rows="6" placeholder="${esc('.markdown-body h1 { color: tomato; }')}">${esc(x.css)}</textarea>
  </div>`).join('');
  return `<p class="settings-note muted">${icon('info')}<span>${esc(t('snippets.about'))}</span></p>
    <div class="snippet-list">${cards || `<p class="panel-hint">${icon('codeBlock')}<span>${esc(t('snippets.none'))}</span></p>`}</div>
    <div class="row"><button type="button" class="button" data-action="snippet-add">${icon('plus')}<span>${esc(t('snippets.add'))}</span></button></div>`;
}

const setSnippets = (fn) => A.update({ cssSnippets: fn((s().cssSnippets ?? []).map((x) => ({ ...x }))) });

export const settingsPages = () => ({ editor: settingsEditor, files: settingsFiles, plugins: settingsPlugins, snippets: settingsSnippets, daily: settingsDaily });

// ───────────────────────── drawing

/** Draws the popup; keeps the caret in the search box (or focuses `focus`). */
function draw(parts, focus = null) {
  const active = document.activeElement;
  const caret = active?.matches?.('[data-n-query]') ? [active.selectionStart, active.selectionEnd] : null;
  const activeSel = active && active !== document.body ? ['data-n-query', 'data-n-vault-name', 'data-n-graph-text', 'data-n-group-query', 'data-n-export-text'].find((a) => active.hasAttribute(a)) : null;
  const activeVal = activeSel ? active.getAttribute(activeSel) : '';
  A.root.innerHTML = A.frame(parts);
  const restore = activeSel ? A.root.querySelector(`[${activeSel}="${CSS.escape(activeVal)}"]`) ?? A.root.querySelector(`[${activeSel}]`) : null;
  const target = restore ?? (focus && !local.focused ? A.root.querySelector(focus) : null);
  if (target) {
    target.focus();
    if (caret && target.setSelectionRange) target.setSelectionRange(...caret);
    local.focused = true;
  }
  A.root.querySelector('.switch-row.active')?.scrollIntoView?.({ block: 'nearest' });
  A.ready();
}

export const renderers = () => ({
  switcher: renderSwitcher, palette: renderPalette, recovery: renderRecovery, templates: renderTemplates, iconpicker: renderIconPicker, graphsettings: renderGraph,
  export: renderExport, hotkeys: renderHotkeys, vaults: renderVaults, print: renderPrint,
});

/** A new opening of the same popup window: start over. */
export function reset() { local = {}; }

// ───────────────────────── events

export function onClick(api, target, event) {
  const value = target.dataset.value;
  switch (target.dataset.action) {
    case 'switch-pick': pickSwitcher(Number(value), event); return true;
    case 'palette-pick': pickPalette(Number(value)); return true;
    case 'template-pick': A.close({ template: value }); return true;
    case 'ip-cat': local.iconCat = value; local.query = ''; renderIconPicker(); A.root.querySelector('[data-ip-grid]')?.scrollTo(0, 0); return true;
    case 'ip-color': local.iconColor = value; renderIconPicker(); return true;
    case 'ip-pick': pickIcon(value); return true;
    case 'ip-reset': A.close({ reset: true }); return true;
    case 'snippet-add': setSnippets((list) => [...list, { name: t('snippets.newName', { n: list.length + 1 }), css: '', on: true }]); return true;
    case 'snippet-delete': setSnippets((list) => list.filter((_, k) => k !== Number(value))); return true;
    case 'template-folder': A.action('open-settings', { tab: 'daily' }); A.close(); return true;
    case 'recovery-note':
      local.path = value; local.time = null; local.snapshots = null; A.state.pager.recoverySnaps = 0;
      A.action('recovery-list', { path: value }); renderRecovery(); return true;
    case 'recovery-snap':
      local.time = Number(value);
      A.action('recovery-text', { path: local.path, time: local.time }); renderRecovery(); return true;
    case 'recovery-copy': if (local.text?.text != null) A.copyText(local.text.text).then(() => A.action('notice', { kind: 'success', text: t('recovery.copied') })); return true;
    case 'recovery-restore': if (local.path && local.time) A.close({ restore: { path: local.path, time: local.time } }); return true;
    case 'recovery-clear':
      if (local.path) { A.action('recovery-clear', { path: local.path }); local.snapshots = { path: local.path, list: [] }; local.time = null; local.text = null; renderRecovery(); }
      return true;
    case 'graph-tab': local.graphTab = value; renderGraph(); return true;
    case 'graph-group-add': {
      const colors = ['#e5484d', '#f76b15', '#ffc53d', '#30a46c', '#0090ff', '#8e4ec6'];
      changeGraph({ groups: [...graphSettings().groups, { query: '', color: colors[graphSettings().groups.length % colors.length] }] });
      return true;
    }
    case 'graph-group-remove': changeGraph({ groups: graphSettings().groups.filter((_, i) => i !== Number(value)) }); return true;
    case 'graph-reset': changeGraph({ ...GRAPH_DEFAULTS, groups: graphSettings().groups }); return true;
    case 'graph-animate': A.action('graph-animate', { local: Boolean(P().local) }); return true;
    case 'export-apply': saveExport(); A.close({ export: { ...local.export } }); return true;
    case 'hotkey-record': local.recording = local.recording === value ? null : value; renderHotkeys(); return true;
    case 'hotkey-clear': setHotkey(value, ''); return true;
    case 'hotkey-reset': setHotkey(value, undefined); return true;
    case 'hotkey-reset-all': local.recording = null; A.update({ hotkeys: {} }); return true;
    case 'vault-open': A.close({ open: value }); return true;
    case 'vault-forget': A.action('vault-forget', { id: value }); local.vaults = (local.vaults ?? []).filter((v) => v.id !== value); renderVaults(); return true;
    case 'vault-open-folder': A.close({ openFolder: true }); return true;
    case 'vault-sample': A.close({ sample: true }); return true;
    case 'vault-create': if ((local.name ?? '').trim()) A.close({ create: { name: local.name.trim(), where: local.where ?? (P().web ? 'browser' : 'desktop') } }); return true;
    case 'print-run': doPrint(); return true;
    case 'print-reset': changePrint({ ...PRINT_DEFAULTS, printer: printSetup().printer }); return true;
    default: break;
  }
  if (target.dataset.nExport !== undefined && target.dataset.value !== undefined && target.hasAttribute('data-n-export')) {
    local.export = { ...local.export, [target.dataset.nExport]: target.dataset.value };
    renderExport();
    return true;
  }
  if (target.hasAttribute('data-n-print-seg')) { changePrint({ [target.dataset.nPrintSeg]: target.dataset.value }); return true; }
  if (target.hasAttribute('data-n-vault-where')) { local.where = target.dataset.value; renderVaults(); return true; }
  return false;
}

export function onChange(api, target) {
  if (target.dataset.nSnippetOn !== undefined && target.hasAttribute('data-n-snippet-on')) { const k = Number(target.dataset.nSnippetOn); setSnippets((list) => list.map((x, i) => (i === k ? { ...x, on: target.checked } : x))); return true; }
  if (target.hasAttribute('data-n-snippet-name')) { const k = Number(target.dataset.nSnippetName); setSnippets((list) => list.map((x, i) => (i === k ? { ...x, name: target.value.trim() || x.name } : x))); return true; }
  if (target.hasAttribute('data-n-snippet-css')) { const k = Number(target.dataset.nSnippetCss); setSnippets((list) => list.map((x, i) => (i === k ? { ...x, css: target.value } : x))); return true; }
  if (target.dataset.nPlugin) { A.update({ plugins: { ...CORE_PLUGINS, ...(s().plugins ?? {}), [target.dataset.nPlugin]: target.checked } }); return true; }
  if (target.hasAttribute('data-n-excluded')) { A.update({ excludedFiles: target.value.split(',').map((x) => x.trim()).filter(Boolean) }); return true; }
  if (target.dataset.nGraph) { changeGraph({ [target.dataset.nGraph]: target.checked }); return true; }
  if (target.dataset.nGraphText) { changeGraph({ [target.dataset.nGraphText]: target.value }); return true; }
  if (target.dataset.nGroupColor !== undefined && target.hasAttribute('data-n-group-color')) {
    const i = Number(target.dataset.nGroupColor);
    changeGraph({ groups: graphSettings().groups.map((g, k) => (k === i ? { ...g, color: target.value } : g)) });
    return true;
  }
  if (target.hasAttribute('data-n-group-query')) {
    const i = Number(target.dataset.nGroupQuery);
    changeGraph({ groups: graphSettings().groups.map((g, k) => (k === i ? { ...g, query: target.value } : g)) });
    return true;
  }
  if (target.dataset.nExportToggle) { local.export = { ...local.export, [target.dataset.nExportToggle]: target.checked }; renderExport(); return true; }
  if (target.dataset.nExportText) { local.export = { ...local.export, [target.dataset.nExportText]: target.value }; return true; }
  if (target.dataset.nPrint) { changePrint({ [target.dataset.nPrint]: target.value }); return true; }
  if (target.dataset.nPrintToggle) { changePrint({ [target.dataset.nPrintToggle]: target.checked }); return true; }
  if (target.hasAttribute('data-n-only-changed')) { local.onlyChanged = target.checked; A.state.pager.hotkeys = 0; renderHotkeys(); return true; }
  return false;
}

export function onInput(api, target) {
  if (target.hasAttribute('data-n-query')) {
    local.query = target.value;
    local.index = 0;
    A.state.pager = {};
    A.render();
    return true;
  }
  if (target.hasAttribute('data-n-vault-name')) {
    local.name = target.value;
    const create = A.root.querySelector('[data-action="vault-create"]');
    if (create) create.disabled = !target.value.trim();
    return true;
  }
  if (target.hasAttribute('data-n-export-text')) { local.export = { ...local.export, [target.dataset.nExportText]: target.value }; return true; }
  return false;
}

/** Steppers named "graph:key" or "print:key" (popup.js handles "setting"). */
export function onStep(api, scope, field, value) {
  if (scope === 'graph') { changeGraph({ [field]: value }); return true; }
  if (scope === 'print') { changePrint({ [field]: value }); return true; }
  return false;
}

export function onKey(api, event) {
  const kind = A.kind;
  if (kind === 'hotkeys' && local.recording) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); local.recording = null; renderHotkeys(); return true; }
    const key = keyFromEvent(event);
    if (!key) return true;
    event.preventDefault();
    setHotkey(local.recording, key);
    return true;
  }
  if (!['switcher', 'palette', 'templates'].includes(kind)) return false;
  const rows = A.root.querySelectorAll('.switch-row');
  const count = kind === 'palette' ? paletteItems().length : kind === 'templates' ? rows.length : rows.length;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'PageDown' || event.key === 'PageUp') {
    event.preventDefault();
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: MAX_ROWS, PageUp: -MAX_ROWS }[event.key];
    local.index = count ? (((local.index ?? 0) + step) % count + count) % count : 0;
    A.render();
    return true;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (kind === 'switcher') pickSwitcher(local.index ?? 0, event);
    else if (kind === 'palette') pickPalette(local.index ?? 0);
    else A.root.querySelector('.switch-row.active')?.click();
    return true;
  }
  return false;
}

export function onMessage(api, message) {
  if (message?.type === 'recovery-list' && message.path === local.path) {
    local.snapshots = { path: message.path, list: message.snapshots ?? [] };
    if (!local.time && local.snapshots.list[0]) {
      local.time = local.snapshots.list[0].time;
      A.action('recovery-text', { path: local.path, time: local.time });
    }
    renderRecovery();
    return true;
  }
  if (message?.type === 'recovery-text' && message.path === local.path) {
    local.text = { path: message.path, time: message.time, text: message.text };
    renderRecovery();
    return true;
  }
  if (message?.type === 'graph-settings') { local.graph = normalizeGraphSettings(message.settings); renderGraph(); return true; }
  return false;
}

export function onResize() { if (A?.kind === 'print') fitPrintPreview(); }
