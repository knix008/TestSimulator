// The left panel's first tab, Tools & insert: every drawing tool and a few edit commands as labelled
// tiles, then the document's components, the items inserted lately and the insert library
// (domain/assets.js) in folding groups. A click on an item puts it in the middle of the view, a drag
// puts it where it is dropped. Every grid is a [data-fill] grid (ui/fillgrid.js): no row has a hole.
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { components } from '../design/model.js';
import { ASSET_GROUPS, assetById, groupItems, searchAssets } from '../domain/assets.js';

/** The tool tiles, in groups: tool ids (tool:…) or command ids. */
export const INSERT_TOOLS = [
  ['select', ['tool:move', 'tool:scale', 'tool:hand', 'tool:eyedropper', 'tool:measure', 'tool:eraser']],
  ['screens', ['tool:screen', 'tool:frame', 'tool:section', 'tool:slice', 'tool:hotspot', 'addFlow']],
  ['shapes', ['tool:rect', 'tool:ellipse', 'tool:line', 'tool:arrow', 'tool:polygon', 'tool:star', 'tool:bubble', 'tool:image']],
  ['draw', ['tool:pen', 'tool:pencil', 'tool:brush', 'tool:highlighter']],
  ['text', ['tool:text', 'tool:sticky', 'tool:table', 'tool:annotation', 'tool:comment', 'addComment']],
  ['edit', ['group', 'frameSelection', 'autoLayout', 'createComponent', 'mask', 'boolean:union', 'boolean:subtract', 'flatten', 'outlineStroke', 'flipH', 'flipV', 'tidyUp']],
];

/** The titles of the tool groups and the library groups (literal keys, so the i18n test finds them). */
const TOOL_GROUP_TITLES = { select: 'insert.toolGroup.select', screens: 'insert.toolGroup.screens', shapes: 'insert.toolGroup.shapes', draw: 'insert.toolGroup.draw', text: 'insert.toolGroup.text', edit: 'insert.toolGroup.edit' };
export const GROUP_TITLES = {
  shapes: 'insert.group.shapes', arrows: 'insert.group.arrows', ui: 'insert.group.ui', mobile: 'insert.group.mobile', web: 'insert.group.web', charts: 'insert.group.charts', devices: 'insert.group.devices',
  text: 'insert.group.text', pictures: 'insert.group.pictures', backgrounds: 'insert.group.backgrounds', palettes: 'insert.group.palettes', logos: 'insert.group.logos', emoji: 'insert.group.emoji', icons: 'insert.group.icons',
};

/** Groups folded until opened (the long ones). */
export const FOLDED_BY_DEFAULT = ['devices', 'backgrounds', 'palettes', 'logos', 'emoji', 'icons'];

const isFolded = (api, id) => {
  const s = api.settings();
  return (s.insertOpen ?? []).includes(id) ? false : (s.insertFolded ?? []).includes(id) || FOLDED_BY_DEFAULT.includes(id);
};

/** One library tile: the picture (an SVG drawing or the item drawn by the renderer) and, for big tiles, the name. */
function assetTile(api, item, small = false) {
  const name = api.language() === 'ko' ? item.ko : item.name;
  const pic = item.svg ? item.svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" class="dz-thumb-svg" ').replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%"') : api.assetThumb(item);
  return `<button class="dz-asset ${small ? 'small' : ''}" data-act="insertAsset" data-arg="${h(item.id)}" draggable="true" data-drag-asset="${h(item.id)}" title="${h(name)}" aria-label="${h(name)}">
    <span class="dz-asset-thumb">${pic}</span>${small ? '' : `<span class="dz-asset-name">${h(name)}</span>`}</button>`;
}

function toolTile(api, id) {
  const command = api.command(id);
  if (!command) return '';
  const active = id.startsWith('tool:') && api.tool() === id.slice(5);
  const label = api.t(command.label);
  return `<button class="dz-tool-tile ${active ? 'active' : ''}" data-command="${h(id)}" title="${h(api.commandTip(id))}" aria-pressed="${active}">${icon(command.icon)}<span>${h(label)}</span></button>`;
}

function groupHtml(api, id, glyph, title, count, body, { searching = false } = {}) {
  const folded = !searching && isFolded(api, id);
  return `<section class="dz-insert-group ${folded ? 'folded' : ''}" data-insert-group="${h(id)}">
    <button class="dz-insert-head" data-act="toggleInsertGroup" data-arg="${h(id)}" aria-expanded="${!folded}" title="${h(api.t(folded ? 'insert.unfold' : 'insert.fold'))}">
      ${icon(folded ? 'chevronRight' : 'chevronDown', 'icon tiny fold')}${icon(glyph, 'icon tiny')}<span>${h(title)}</span><span class="count">${count}</span></button>
    ${folded ? '' : body}
  </section>`;
}

export function insertHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const query = (api.insertQuery() ?? '').trim().toLowerCase();
  const searching = Boolean(query);
  const out = [];

  // Tools
  const toolGroups = INSERT_TOOLS.map(([id, ids]) => [id, ids.filter((c) => api.command(c) && (!searching || api.t(api.command(c).label).toLowerCase().includes(query)))]).filter(([, ids]) => ids.length);
  if (toolGroups.length) {
    out.push(groupHtml(api, 'tools', 'moveTool', t('insert.tools'), toolGroups.reduce((n, [, ids]) => n + ids.length, 0),
      toolGroups.map(([id, ids]) => `<div class="dz-insert-sub">${h(t(TOOL_GROUP_TITLES[id]))}</div><div class="dz-tool-grid" data-fill="84">${ids.map((c) => toolTile(api, c)).join('')}</div>`).join(''), { searching }));
  }

  // Components of this document and of the libraries it uses
  const match = (s) => !searching || String(s).toLowerCase().includes(query);
  const local = components(tab.doc).filter((c) => match(c.node.name) || match(c.set?.name ?? ''));
  const libs = (tab.doc.libraries ?? []).flatMap((lib) => (lib.components ?? []).filter((c) => match(c.name) || match(c.setName ?? '')).map((c) => ({ c, lib })));
  if (local.length || libs.length || !searching) {
    const tile = (comp, title) => `<button class="dz-asset" data-act="insertComponent" data-arg="${h(comp.id)}" draggable="true" data-drag-component="${h(comp.id)}" title="${h(title)}">
      <span class="dz-asset-thumb">${api.thumbnail(comp)}</span><span class="dz-asset-name">${h(comp.name.replace(/^.*\//, ''))}</span></button>`;
    const tiles = [...local.map((c) => tile(c.node, `${c.set ? `${c.set.name} / ` : ''}${c.node.name}`)), ...libs.map(({ c, lib }) => tile(c, `${c.setName ? `${c.setName} / ` : ''}${c.name} — ${lib.name}`))];
    const body = tiles.length ? `<div class="dz-asset-grid" data-fill="78">${tiles.join('')}</div>` : `<p class="panel-hint">${icon('info')}<span>${h(t('assets.noComponents'))}</span></p>`;
    out.push(groupHtml(api, 'components', 'componentLayer', t('insert.components'), tiles.length, `${body}<div class="dz-insert-actions"><button class="button small" data-act="libraries">${icon('library', 'icon tiny')}<span>${h(t('assets.libraries'))}</span></button></div>`, { searching }));
  }

  // Recently inserted
  const recent = (api.settings().recentAssets ?? []).map(assetById).filter(Boolean).filter((item) => !searching || match(item.name) || match(item.ko));
  if (recent.length) out.push(groupHtml(api, 'recent', 'recent', t('insert.recent'), recent.length, `<div class="dz-asset-grid" data-fill="64">${recent.map((item) => assetTile(api, item, true)).join('')}</div>`, { searching }));

  // The library
  const groups = searching ? searchAssets(query) ?? [] : ASSET_GROUPS;
  for (const g of groups) {
    const items = searching ? g.items : groupItems(g);
    const small = g.id === 'icons' || g.id === 'emoji';
    out.push(groupHtml(api, g.id, g.icon, t(GROUP_TITLES[g.id]), items.length,
      `<div class="dz-asset-grid ${small ? 'icons' : ''}" data-fill="${small ? 34 : 64}">${items.map((item) => assetTile(api, item, small)).join('')}</div>`, { searching }));
  }
  if (searching && !out.length) out.push(`<p class="panel-hint">${icon('info')}<span>${h(t('insert.noResults'))}</span></p>`);

  return `<div class="dz-subhead"><label class="search-box small grow" title="${h(t('insert.search'))}">${icon('search', 'icon tiny')}<input type="search" id="insert-search" value="${h(api.insertQuery())}" placeholder="${h(t('insert.search'))}" aria-label="${h(t('insert.search'))}" /></label>
      <button class="icon-button" data-act="foldInsertGroups" title="${h(t('insert.foldAll'))}" aria-label="${h(t('insert.foldAll'))}">${icon('collapseAll', 'icon tiny')}</button></div>
    <div class="dz-insert">${out.join('')}</div>`;
}
