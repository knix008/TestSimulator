// The left panel's first tab, Tools & insert: every drawing tool and a few edit commands as labelled
// tiles, then the document's components, the items inserted lately and the insert library
// (domain/assets.js) in folding groups. A click on an item puts it in the middle of the view, a drag
// puts it where it is dropped. Each kind of tile has one size and a fixed number per row (TOOL_COLUMNS,
// ASSET_COLUMNS), and every group holds whole rows. Only grids whose count varies (components, recent,
// search results) are [data-fill] grids (ui/fillgrid.js), which widen the last row instead.
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { components } from '../design/model.js';
import { ASSET_GROUPS, assetById, groupItems, searchAssets } from '../domain/assets.js';

/** The tool tiles, in groups: tool ids (tool:…) or command ids. */
// Every group holds a multiple of TOOL_COLUMNS tiles, so each row of every group is full and alike.
export const TOOL_COLUMNS = 8;
export const INSERT_TOOLS = [
  ['select', ['tool:move', 'tool:scale', 'tool:hand', 'tool:comment', 'tool:eyedropper', 'tool:measure', 'tool:eraser', 'selectAll', 'selectMatching', 'selectNone', 'selectParent', 'zoomIn', 'zoomOut', 'zoomFit', 'zoomSelection', 'rulers']],
  ['screens', ['tool:screen', 'tool:frame', 'tool:section', 'tool:slice', 'tool:hotspot', 'addScreen', 'duplicateScreen', 'addPage', 'prevPage', 'nextPage', 'addFlow', 'addInteraction', 'play', 'showAllLinks', 'frameLabels', 'layoutGrids']],
  ['shapes', ['tool:rect', 'tool:ellipse', 'tool:line', 'tool:arrow', 'tool:polygon', 'tool:star', 'tool:bubble', 'tool:image', 'tool:pen', 'tool:pencil', 'tool:brush', 'tool:highlighter', 'importImages', 'boolean:intersect', 'boolean:exclude', 'copyAsSvg']],
  ['text', ['tool:text', 'tool:sticky', 'tool:table', 'tool:annotation', 'importSvg', 'importDesign', 'bold', 'italic', 'underline', 'strikethrough', 'textLeft', 'textCenter', 'textRight', 'bulletList', 'numberList', 'upperCase']],
  ['edit', ['group', 'ungroup', 'frameSelection', 'autoLayout', 'removeAutoLayout', 'createComponent', 'combineVariants', 'detachInstance', 'mask', 'boolean:union', 'boolean:subtract', 'flatten', 'outlineStroke', 'flipH', 'flipV', 'tidyUp']],
  ['arrange', ['alignLeft', 'alignCenter', 'alignRight', 'alignTop', 'alignMiddle', 'alignBottom', 'distributeH', 'distributeV', 'bringFront', 'bringForward', 'sendBackward', 'sendBack', 'duplicate', 'delete', 'lock', 'hide']],
];

/** The titles of the tool groups and the library groups (literal keys, so the i18n test finds them). */
const TOOL_GROUP_TITLES = { select: 'insert.toolGroup.select', screens: 'insert.toolGroup.screens', shapes: 'insert.toolGroup.shapes', text: 'insert.toolGroup.text', edit: 'insert.toolGroup.edit', arrange: 'insert.toolGroup.arrange' };
export const GROUP_TITLES = {
  shapes: 'insert.group.shapes', arrows: 'insert.group.arrows', ui: 'insert.group.ui', mobile: 'insert.group.mobile', web: 'insert.group.web', charts: 'insert.group.charts', devices: 'insert.group.devices',
  text: 'insert.group.text', pictures: 'insert.group.pictures', backgrounds: 'insert.group.backgrounds', palettes: 'insert.group.palettes', myPalettes: 'insert.group.myPalettes', logos: 'insert.group.logos', emoji: 'insert.group.emoji', icons: 'insert.group.icons',
};

/** Library tiles per row, by kind: icon tiles (8, like the tools), picture tiles (5), named tiles (4). */
export const ASSET_COLUMNS = { icon: 8, picture: 5, named: 4 };
export const assetKind = (groupId) => (['shapes', 'arrows', 'emoji', 'icons'].includes(groupId) ? 'icon' : groupId === 'devices' ? 'named' : 'picture');

/** Groups folded until opened (the long ones). */
export const FOLDED_BY_DEFAULT = ['devices', 'backgrounds', 'palettes', 'logos', 'emoji', 'icons'];

const isFolded = (api, id) => {
  const s = api.settings();
  return (s.insertOpen ?? []).includes(id) ? false : (s.insertFolded ?? []).includes(id) || FOLDED_BY_DEFAULT.includes(id);
};

/** One library tile: the picture (an SVG drawing or the item drawn by the renderer); only named tiles show the name. */
function assetTile(api, item, kind = 'picture') {
  const name = api.language() === 'ko' ? item.ko : item.name;
  const pic = item.svg ? item.svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" class="dz-thumb-svg" ').replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%"') : api.assetThumb(item);
  return `<button class="dz-asset kind-${kind}" data-act="insertAsset" data-arg="${h(item.id)}" draggable="true" data-drag-asset="${h(item.id)}" title="${h(name)}" aria-label="${h(name)}">
    <span class="dz-asset-thumb">${pic}</span>${kind === 'named' ? `<span class="dz-asset-name">${h(name)}</span>` : ''}</button>`;
}
/** A library grid: a fixed number per row, or (counts that vary) a [data-fill] grid without holes. */
const assetGrid = (kind, tiles, fill = false) => `<div class="dz-asset-grid kind-${kind}" ${fill ? `data-fill="${kind === 'icon' ? 34 : 56}"` : `style="--asset-columns:${ASSET_COLUMNS[kind]}"`}>${tiles}</div>`;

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
      toolGroups.map(([id, ids]) => `<div class="dz-insert-sub">${h(t(TOOL_GROUP_TITLES[id]))}</div><div class="dz-tool-grid" style="--tool-columns:${TOOL_COLUMNS}">${ids.map((c) => toolTile(api, c)).join('')}</div>`).join(''), { searching }));
  }

  // Components of this document and of the libraries it uses
  const match = (s) => !searching || String(s).toLowerCase().includes(query);
  const local = components(tab.doc).filter((c) => match(c.node.name) || match(c.set?.name ?? ''));
  const libs = (tab.doc.libraries ?? []).flatMap((lib) => (lib.components ?? []).filter((c) => match(c.name) || match(c.setName ?? '')).map((c) => ({ c, lib })));
  if (local.length || libs.length || !searching) {
    const tile = (comp, title) => `<button class="dz-asset kind-picture" data-act="insertComponent" data-arg="${h(comp.id)}" draggable="true" data-drag-component="${h(comp.id)}" title="${h(title)}">
      <span class="dz-asset-thumb">${api.thumbnail(comp)}</span></button>`;
    const tiles = [...local.map((c) => tile(c.node, `${c.set ? `${c.set.name} / ` : ''}${c.node.name}`)), ...libs.map(({ c, lib }) => tile(c, `${c.setName ? `${c.setName} / ` : ''}${c.name} — ${lib.name}`))];
    const body = tiles.length ? assetGrid('picture', tiles.join(''), true) : `<p class="panel-hint">${icon('info')}<span>${h(t('assets.noComponents'))}</span></p>`;
    out.push(groupHtml(api, 'components', 'componentLayer', t('insert.components'), tiles.length, `${body}<div class="dz-insert-actions"><button class="button small" data-act="libraries">${icon('library', 'icon tiny')}<span>${h(t('assets.libraries'))}</span></button></div>`, { searching }));
  }

  // Recently inserted
  const recent = (api.settings().recentAssets ?? []).map(assetById).filter(Boolean).filter((item) => !searching || match(item.name) || match(item.ko));
  if (recent.length) out.push(groupHtml(api, 'recent', 'recent', t('insert.recent'), recent.length, assetGrid('icon', recent.map((item) => assetTile(api, item, 'icon')).join(''), true), { searching }));

  // The library
  const groups = searching ? searchAssets(query) ?? [] : ASSET_GROUPS;
  for (const g of groups) {
    const items = searching ? g.items : groupItems(g);
    const kind = assetKind(g.id);
    const grid = items.length ? assetGrid(kind, items.map((item) => assetTile(api, item, kind)).join(''), searching || g.custom) : '';
    // The user's own palettes: any number (a [data-fill] grid), a hint while there are none, and the button that makes one.
    const body = g.custom ? `${grid || `<p class="panel-hint">${icon('info')}<span>${h(t('palette.none'))}</span></p>`}<div class="dz-insert-actions"><button class="button small" data-act="newPalette">${icon('paletteNew', 'icon tiny')}<span>${h(t('palette.new'))}</span></button></div>` : grid;
    out.push(groupHtml(api, g.id, g.icon, t(GROUP_TITLES[g.id]), items.length, body, { searching }));
  }
  if (searching && !out.length) out.push(`<p class="panel-hint">${icon('info')}<span>${h(t('insert.noResults'))}</span></p>`);

  return `<div class="dz-subhead"><label class="search-box small grow" title="${h(t('insert.search'))}">${icon('search', 'icon tiny')}<input type="search" id="insert-search" value="${h(api.insertQuery())}" placeholder="${h(t('insert.search'))}" aria-label="${h(t('insert.search'))}" /></label>
      <button class="small-button" data-act="foldInsertGroups" data-arg="fold" title="${h(t('insert.foldAllTip'))}">${icon('collapseAll', 'icon tiny')}<span>${h(t('insert.foldAllShort'))}</span></button>
      <button class="small-button" data-act="foldInsertGroups" data-arg="open" title="${h(t('insert.openAllTip'))}">${icon('expandAll', 'icon tiny')}<span>${h(t('insert.openAllShort'))}</span></button></div>
    <div class="dz-insert">${out.join('')}</div>`;
}
