// The side and bottom panels. Each has a title bar (icon, name, tabs, collapse button); a collapsed
// side panel becomes a narrow rail of tab icons, and a click on one opens the panel at that tab.
//   left   Layers · Objects (the element tree) · Symbols (the shape library) · Explorer (files)
//   right  Properties (fill, stroke, geometry, text, effects) · Align & transform · XML attributes · Swatches · History
//   bottom Source (the SVG text) · Problems · Log
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { KINDS, baseName, dirName, formatSize, kindOf } from '../domain/doctypes.js';
import { LIBRARY, LIBRARY_GROUPS, libraryMarkup } from '../domain/library.js';
import { layersOf, isLayer, isGraphic, displayName, isLocked, isHidden, labelOf, NON_RENDERED } from '../editor/svgdoc.js';
import { ownStyle } from '../editor/style.js';
import { propsBody } from './props.js';

export const LEFT_TABS = [['layers', 'layers'], ['objects', 'objectTree'], ['symbols', 'shapes'], ['explorer', 'explorer']];
export const RIGHT_TABS = [['props', 'sliders'], ['align', 'alignCenter'], ['xml', 'xmlEditor'], ['swatches', 'swatches'], ['history', 'history']];
export const BOTTOM_TABS = [['source', 'codeFile'], ['problems', 'problems'], ['log', 'logList']];

const PLACE_ICONS = { drive: 'drive', root: 'drive', home: 'homeFolder', desktop: 'desktopFolder', documents: 'documentsFolder', downloads: 'downloadsFolder' };
const fileIcon = (name) => KINDS[kindOf(name)]?.icon ?? 'file';
const time = (ms) => (ms ? new Date(ms).toLocaleString() : '—');

/** The icon of an element in the trees and lists. */
export const TAG_ICONS = { g: 'group', a: 'link', path: 'pathIcon', rect: 'rectTool', circle: 'circleIcon', ellipse: 'ellipseTool', line: 'lineTool', polyline: 'polylineIcon', polygon: 'starTool', text: 'textTool', tspan: 'textTool', textPath: 'textPathIcon', image: 'image', use: 'cloneIcon', svg: 'svgFile', symbol: 'symbolIcon', switch: 'group', foreignObject: 'codeFile' };
export const tagIcon = (el) => (isLayer(el) ? 'layers' : TAG_ICONS[el.localName] ?? 'dot');

/** One tab: icon and name (and a count), like the document tabs. */
const tabButton = (side, [id, glyph], current, counts, attr = 'data-panel-tab') => `<button type="button" class="ptab ${id === current ? 'active' : ''}" ${attr}="${side}:${id}" role="tab" aria-selected="${id === current}" title="${escapeHtml(t(`panel.${id}`))}">${icon(glyph)}<span class="ptab-name">${escapeHtml(t(`panel.${id}`))}</span>${counts[id] ? `<i class="ptab-count">${counts[id]}</i>` : ''}</button>`;

/** The bottom panel's own icon at the start of its tab bar (the side panels have a title bar). */
const BOTTOM_TITLE = () => `<span class="ptab-title" title="${escapeHtml(t('panel.bottom'))}" aria-hidden="true">${icon('outputPanel')}</span>`;

/** The fold (open) or unfold (folded) button of a panel. */
export function foldButton(side, open) {
  // A panel outline with an arrow into its strip (fold) or out of it (unfold), for each side.
  const glyph = { left: open ? 'foldLeft' : 'unfoldLeft', right: open ? 'foldRight' : 'unfoldRight', bottom: open ? 'foldBottom' : 'unfoldBottom' }[side];
  const label = t(open ? 'panel.collapse' : 'panel.expand');
  return `<button type="button" class="tool-button panel-fold" ${open ? 'data-panel-collapse' : 'data-panel-expand'}="${side}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
}

/**
 * The tab bar of a panel: its tabs (icon and name), the tab's own buttons, and for the bottom panel
 * the fold button at the right (the side panels fold from their title bar, ui/app's shell).
 */
function head(side, tabs, current, counts = {}, extra = '') {
  return `<div class="panel-header panel-tabbar" data-panel-head="${side}">
    ${side === 'bottom' ? BOTTOM_TITLE() : ''}<div class="ptabs" role="tablist" aria-label="${escapeHtml(t(`panel.${side}`))}">${tabs.map((tab) => tabButton(side, tab, current, counts)).join('')}</div>
    ${extra ? `<span class="ptab-extra">${extra}</span>` : ''}${side === 'bottom' ? foldButton('bottom', true) : ''}
  </div>`;
}

function rail(side, tabs, counts = {}) {
  return `<div class="panel-rail-thin">
    ${foldButton(side, false)}
    ${tabs.map(([id, glyph]) => `<button class="icon-button rail-tab" data-panel-open="${side}:${id}" title="${escapeHtml(t(`panel.${id}`))}">${icon(glyph)}${counts[id] ? `<i class="panel-badge">${counts[id]}</i>` : ''}</button>`).join('')}
  </div>`;
}

const hint = (glyph, text) => `<p class="panel-hint">${icon(glyph)}<span>${escapeHtml(text)}</span></p>`;
const toolRow = (buttons) => `<div class="panel-toolrow">${buttons.map(([attr, glyph, tip, on, disabled]) => `<button class="icon-button ${on ? 'active' : ''}" ${attr} title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`).join('')}</div>`;

// ───────────────────────── left

export function renderLeft(app, host) {
  const s = app.settings();
  if (!s.leftOpen) { host.innerHTML = rail('left', LEFT_TABS); return; }
  const tab = s.leftTab;
  const body = tab === 'layers' ? layersBody(app) : tab === 'objects' ? objectsBody(app) : tab === 'symbols' ? symbolsBody(app) : explorerBody(app);
  const scroll = host.querySelector('.panel-body')?.scrollTop ?? 0;
  host.innerHTML = head('left', LEFT_TABS, tab) + `<div class="panel-body">${body}</div>`;
  const panelBody = host.querySelector('.panel-body');
  if (panelBody && renderLeft.lastTab === tab) panelBody.scrollTop = scroll;
  renderLeft.lastTab = tab;
}

function layersBody(app) {
  const doc = app.docShown();
  if (!doc) return hint('info', t('panel.noDocument'));
  const layers = layersOf(doc.svg).reverse();
  const current = doc.layer;
  const tools = toolRow([
    ['data-layer-action="add"', 'layerAdd', t('layer.add')],
    ['data-layer-action="duplicate"', 'copy', t('layer.duplicate'), false, !current],
    ['data-layer-action="up"', 'arrowUpSmall', t('layer.raise'), false, !current],
    ['data-layer-action="down"', 'arrowDownSmall', t('layer.lower'), false, !current],
    ['data-layer-action="merge"', 'layerMerge', t('layer.mergeDown'), false, !current || layers.indexOf(current) === layers.length - 1],
    ['data-layer-action="delete"', 'trash', t('layer.delete'), false, !current],
  ]);
  if (!layers.length) return tools + hint('info', t('layer.none'));
  const rows = layers.map((layer) => {
    const hidden = isHidden(layer);
    const locked = isLocked(layer);
    const count = [...layer.children].filter((el) => isGraphic(el)).length;
    const opacity = Math.round((parseFloat(ownStyle(layer, 'opacity') || '1') || 0) * 100);
    return `<div class="layer-row ${layer === current ? 'current' : ''} ${hidden ? 'is-hidden' : ''}" data-layer="${escapeHtml(layer.id)}" title="${escapeHtml(labelOf(layer) || layer.id)}">
      <button class="icon-button mini" data-layer-toggle="hide" data-id="${escapeHtml(layer.id)}" title="${escapeHtml(t(hidden ? 'layer.show' : 'layer.hide'))}">${icon(hidden ? 'eyeOff' : 'eye')}</button>
      <button class="icon-button mini" data-layer-toggle="lock" data-id="${escapeHtml(layer.id)}" title="${escapeHtml(t(locked ? 'layer.unlock' : 'layer.lock'))}">${icon(locked ? 'lock' : 'unlock')}</button>
      <span class="layer-name" data-layer-name="${escapeHtml(layer.id)}">${escapeHtml(labelOf(layer) || layer.id)}</span>
      <small class="muted">${count}</small>
      <small class="layer-opacity" title="${escapeHtml(t('prop.opacity'))}">${opacity}%</small>
    </div>`;
  }).join('');
  const cur = current && current.isConnected ? current : null;
  const opacity = cur ? Math.round((parseFloat(ownStyle(cur, 'opacity') || '1') || 0) * 100) : 100;
  const blend = cur ? ownStyle(cur, 'mix-blend-mode') || 'normal' : 'normal';
  const props = cur ? `<div class="layer-props form-rows compact">
      <div class="row"><span class="row-label">${icon('opacity')}<span>${escapeHtml(t('prop.opacity'))}</span></span><span class="row-control">${stepper('data-layer-opacity', opacity, 0, 100, 5, '%')}</span></div>
      <div class="row"><span class="row-label">${icon('blend')}<span>${escapeHtml(t('prop.blend'))}</span></span><span class="row-control"><select data-layer-blend>${['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference'].map((m) => `<option value="${m}" ${m === blend ? 'selected' : ''}>${escapeHtml(t(`blend.${m}`))}</option>`).join('')}</select></span></div>
    </div>` : '';
  return `${tools}<div class="layer-list">${rows}</div>${props}<p class="muted small-note">${escapeHtml(t('layer.note'))}</p>`;
}

/** A number box with − and + on either side (the value and its unit in the middle). */
export function stepper(attr, value, min, max, step = 1, unit = '', { disabled = false, id = '' } = {}) {
  const v = Number.isFinite(Number(value)) ? value : '';
  return `<span class="stepper ${disabled ? 'disabled' : ''}" data-stepper>
    <button type="button" class="stepper-button" data-step="-1" ${disabled ? 'disabled' : ''} tabindex="-1" aria-label="−">${icon('minus')}</button>
    <input type="text" inputmode="decimal" class="stepper-value" ${attr} ${id ? `id="${id}"` : ''} value="${escapeHtml(v)}" data-min="${min}" data-max="${max}" data-stepsize="${step}" ${disabled ? 'disabled' : ''}/>
    ${unit ? `<span class="stepper-unit">${escapeHtml(unit)}</span>` : ''}
    <button type="button" class="stepper-button" data-step="1" ${disabled ? 'disabled' : ''} tabindex="-1" aria-label="+">${icon('plus')}</button>
  </span>`;
}

function objectsBody(app) {
  const doc = app.docShown();
  if (!doc) return hint('info', t('panel.noDocument'));
  const selected = new Set(doc.selection);
  const expanded = app.state.treeOpen;
  const rows = [];
  const walk = (parent, depth) => {
    const kids = [...parent.children].filter((el) => isGraphic(el) || isLayer(el)).reverse();
    for (const el of kids) {
      if (NON_RENDERED.has(el.localName)) continue;
      const container = el.localName === 'g' || el.localName === 'a' || el.localName === 'switch';
      const key = el.id || null;
      const open = container && (isLayer(el) ? !expanded.closed.has(key) : expanded.open.has(key));
      const hidden = isHidden(el);
      const locked = isLocked(el);
      const children = container ? [...el.children].filter((c) => isGraphic(c)).length : 0;
      rows.push(`<div class="tree-row obj-row ${selected.has(el) ? 'current' : ''} ${isLayer(el) ? 'layer' : ''} ${hidden ? 'is-hidden' : ''} ${el === doc.context ? 'context' : ''}" style="--depth:${depth}" data-obj="${app.objKey(el)}" title="${escapeHtml(`<${el.localName}> ${displayName(el)}`)}">
        ${container && children ? `<button class="tree-caret" data-obj-toggle="${app.objKey(el)}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}</button>` : '<i class="tree-spacer"></i>'}
        ${icon(tagIcon(el))}<span class="obj-name">${escapeHtml(displayName(el))}</span>
        <span class="obj-flags"><button class="icon-button mini" data-obj-hide="${app.objKey(el)}" title="${escapeHtml(t(hidden ? 'layer.show' : 'layer.hide'))}">${icon(hidden ? 'eyeOff' : 'eye')}</button><button class="icon-button mini" data-obj-lock="${app.objKey(el)}" title="${escapeHtml(t(locked ? 'layer.unlock' : 'layer.lock'))}">${icon(locked ? 'lock' : 'unlock')}</button></span>
      </div>`);
      if (open) walk(el, depth + 1);
      if (rows.length > 3000) return;
    }
  };
  walk(doc.svg, 0);
  const tools = toolRow([
    ['data-command="raise"', 'raise', t('action.raise'), false, !doc.selection.length],
    ['data-command="lower"', 'lower', t('action.lower'), false, !doc.selection.length],
    ['data-command="group"', 'group', t('action.group'), false, doc.selection.length < 1],
    ['data-command="ungroup"', 'ungroup', t('action.ungroup'), false, !doc.selection.some((el) => el.localName === 'g')],
    ['data-command="rename"', 'edit', t('action.rename'), false, doc.selection.length !== 1],
    ['data-command="delete"', 'trash', t('action.delete'), false, !doc.selection.length],
  ]);
  return `${tools}<div class="obj-tree" role="tree">${rows.join('') || hint('info', t('objects.empty'))}</div>`;
}

function symbolsBody(app) {
  const L = getLanguage();
  const s = app.settings();
  const doc = app.docShown();
  const filter = app.state.symbolFilter.toLowerCase();
  const style = { fill: s.defaultFill, stroke: s.defaultStroke, strokeWidth: 2 };
  const docSymbols = doc ? [...doc.svg.querySelectorAll('symbol[id]')] : [];
  const search = `<div class="search-box">${icon('search')}<input data-symbol-filter value="${escapeHtml(app.state.symbolFilter)}" placeholder="${escapeHtml(t('symbols.search'))}"/></div>`;
  // Small tiles, six to a row (the name shows on hover): every library group fills its rows.
  const tile = (it) => `<button class="symbol-tile" data-symbol="${it.id}" draggable="true" title="${escapeHtml(it[L])}" aria-label="${escapeHtml(it[L])}"><svg viewBox="-4 -4 108 108" aria-hidden="true">${libraryMarkup(it, style)}</svg></button>`;
  const groups = LIBRARY_GROUPS.map((g) => {
    const items = LIBRARY.filter((it) => it.group === g.id && (!filter || it.ko.toLowerCase().includes(filter) || it.en.toLowerCase().includes(filter) || it.id.toLowerCase().includes(filter)));
    if (!items.length) return '';
    const open = filter || !app.state.symbolClosed.has(g.id);
    return `<section class="symbol-group"><h4 data-symbol-group="${g.id}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}${icon(g.icon)}<span>${escapeHtml(g[L])}</span><small>${items.length}</small></h4>${open ? `<div class="symbol-grid">${items.map(tile).join('')}</div>` : ''}</section>`;
  }).join('');
  const mine = docSymbols.length ? `<section class="symbol-group"><h4>${icon('symbolIcon')}<span>${escapeHtml(t('symbols.document'))}</span><small>${docSymbols.length}</small></h4><div class="symbol-grid">${docSymbols.map((sym) => `<button class="symbol-tile" data-doc-symbol="${escapeHtml(sym.id)}" title="${escapeHtml(labelOf(sym) || sym.id)}"><svg viewBox="${escapeHtml(sym.getAttribute('viewBox') || '0 0 100 100')}" aria-hidden="true"><use href="#${escapeHtml(sym.id)}"/></svg></button>`).join('')}</div></section>` : '';
  return `${search}<p class="muted small-note">${escapeHtml(t('symbols.note'))}</p>${mine}${groups || hint('info', t('symbols.none'))}`;
}

function explorerBody(app) {
  const ex = app.state.explorer;
  if (!app.desktop) return `${hint('info', t('explorer.web'))}<div class="panel-actions"><button class="button small" data-command="open">${icon('folderOpen')}<span>${escapeHtml(t('action.open'))}</span></button></div>`;
  const places = (ex.places ?? []).map((p) => `<button class="place ${ex.root && samePath(ex.root, p.path) ? 'active' : ''}" data-explorer-root="${escapeHtml(p.path)}" title="${escapeHtml(p.path)}">${icon(PLACE_ICONS[p.kind] ?? 'folder')}<span>${escapeHtml(p.kind === 'drive' || p.kind === 'root' ? p.name : t(`place.${p.kind}`, null, p.name))}</span></button>`).join('');
  const tools = toolRow([
    ['data-explorer="up"', 'folderUp', t('explorer.up'), false, !(ex.root && dirName(ex.root))],
    ['data-explorer="choose"', 'folderOpen', t('explorer.choose')],
    ['data-explorer="docFolder"', 'goTo', t('explorer.docFolder'), false, !(app.activeDoc()?.path && !app.activeDoc().web)],
    ['data-explorer="refresh"', 'refresh', t('explorer.refresh')],
    ['data-explorer="hidden"', 'eye', t('explorer.hidden'), ex.showHidden],
    ['data-explorer="allFiles"', 'filter', t('explorer.allFiles'), ex.allFiles],
    ['data-explorer="collapseAll"', 'foldAll', t('explorer.collapseAll')],
  ]);
  const tree = ex.root ? `<div class="explorer-path" title="${escapeHtml(ex.root)}">${icon('folder')}<span>${escapeHtml(ex.root)}</span></div><div class="explorer-tree" role="tree">${treeRows(app, ex.root, 0)}</div>` : hint('info', t('explorer.pick'));
  return `<div class="explorer-places">${places}</div>${tools}${tree}`;
}

function treeRows(app, dir, depth) {
  const ex = app.state.explorer;
  const entries = ex.cache.get(dir);
  if (!entries) { app.loadDir(dir); return `<div class="tree-row muted" style="--depth:${depth}">${icon('hourglass')}<span>${escapeHtml(t('explorer.loading'))}</span></div>`; }
  if (entries.error) return `<div class="tree-row danger-text" style="--depth:${depth}">${icon('error')}<span>${escapeHtml(entries.error)}</span></div>`;
  const shown = entries.filter((e) => e.dir || ex.allFiles || kindOf(e.name) !== 'other');
  if (!shown.length) return `<div class="tree-row muted" style="--depth:${depth}"><span>${escapeHtml(t('explorer.empty'))}</span></div>`;
  const active = app.activeDoc()?.path;
  return shown.map((e) => {
    if (e.dir) {
      const open = ex.expanded.has(e.path);
      return `<div class="tree-row folder ${open ? 'open' : ''}" style="--depth:${depth}" data-tree-dir="${escapeHtml(e.path)}" role="treeitem" aria-expanded="${open}" title="${escapeHtml(e.path)}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}${icon('folder')}<span>${escapeHtml(e.name)}</span></div>${open ? treeRows(app, e.path, depth + 1) : ''}`;
    }
    return `<div class="tree-row file ${active && samePath(active, e.path) ? 'current' : ''}" style="--depth:${depth}" data-tree-file="${escapeHtml(e.path)}" role="treeitem" title="${escapeHtml(`${e.path}\n${formatSize(e.size)} · ${time(e.mtime)}`)}"><i class="tree-spacer"></i>${icon(fileIcon(e.name))}<span>${escapeHtml(e.name)}</span><small>${escapeHtml(formatSize(e.size))}</small></div>`;
  }).join('');
}

const samePath = (a, b) => String(a).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() === String(b).replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

// ───────────────────────── right

export function renderRight(app, host) {
  const s = app.settings();
  const doc = app.docShown();
  const counts = { history: doc ? doc.history.index : 0 };
  if (!s.rightOpen) { host.innerHTML = rail('right', RIGHT_TABS); return; }
  const tab = s.rightTab;
  const body = tab === 'props' ? propsBody(app) : tab === 'align' ? alignBody(app) : tab === 'xml' ? xmlBody(app) : tab === 'swatches' ? swatchesBody(app) : historyBody(app);
  const scroll = host.querySelector('.panel-body')?.scrollTop ?? 0;
  host.innerHTML = head('right', RIGHT_TABS, tab, counts) + `<div class="panel-body">${body}</div>`;
  const panelBody = host.querySelector('.panel-body');
  if (panelBody && renderRight.lastTab === tab) panelBody.scrollTop = scroll;
  renderRight.lastTab = tab;
}

const section = (glyph, title, body, extra = '') => `<section class="prop-section"><h3 class="info-sub">${icon(glyph)}<span>${escapeHtml(title)}</span><span class="grow"></span>${extra}</h3>${body}</section>`;
const gridButtons = (list, cols = 4) => `<div class="button-grid" style="--cols:${cols}">${list.map(([cmd, glyph, label, disabled]) => `<button class="grid-button" data-command="${cmd}" title="${escapeHtml(label)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;

function alignBody(app) {
  const doc = app.docShown();
  if (!doc) return hint('info', t('panel.noDocument'));
  const n = doc.selection.length;
  const s = app.state.align;
  const relative = `<div class="row"><span class="row-label">${icon('target')}<span>${escapeHtml(t('align.relative'))}</span></span><span class="row-control"><select data-align-relative>${['selection', 'first', 'last', 'biggest', 'smallest', 'page', 'drawing'].map((v) => `<option value="${v}" ${s.relative === v ? 'selected' : ''}>${escapeHtml(t(`align.to.${v}`))}</option>`).join('')}</select></span></div>
    <div class="row"><span class="row-label">${icon('group')}<span>${escapeHtml(t('align.asGroup'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-align-group ${s.asGroup ? 'checked' : ''}/><span class="switch"></span></label></span></div>`;
  const none = !n;
  const align = gridButtons([
    ['alignLeft', 'alignLeft', t('action.alignLeft'), none], ['alignHCenter', 'alignCenter', t('action.alignHCenter'), none], ['alignRight', 'alignRight', t('action.alignRight'), none],
    ['alignTop', 'alignTop', t('action.alignTop'), none], ['alignVCenter', 'alignMiddle', t('action.alignVCenter'), none], ['alignBottom', 'alignBottom', t('action.alignBottom'), none],
  ], 3);
  const few = n < 3;
  const two = n < 2;
  const dist = gridButtons([
    ['distLefts', 'distLeft', t('action.distLefts'), few], ['distHCenters', 'distHCenter', t('action.distHCenters'), few], ['distRights', 'distRight', t('action.distRights'), few], ['distHGaps', 'distHGap', t('action.distHGaps'), two],
    ['distTops', 'distTop', t('action.distTops'), few], ['distVCenters', 'distVCenter', t('action.distVCenters'), few], ['distBottoms', 'distBottom', t('action.distBottoms'), few], ['distVGaps', 'distVGap', t('action.distVGaps'), two],
  ], 4);
  const tr = app.state.transform;
  const field = (key, label, glyph, unit, step = 1) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${stepper(`data-transform-field="${key}"`, tr[key], -100000, 100000, step, unit)}</span></div>`;
  const transform = `<div class="form-rows compact">
      ${field('moveX', t('transform.moveX'), 'moveHandle', 'px')}${field('moveY', t('transform.moveY'), 'moveHandle', 'px')}
      ${field('scaleX', t('transform.scaleX'), 'scaleIcon', '%')}${field('scaleY', t('transform.scaleY'), 'scaleIcon', '%')}
      ${field('rotate', t('transform.rotate'), 'rotateCW', '°', 15)}
      ${field('skewX', t('transform.skewX'), 'skewIcon', '°', 5)}${field('skewY', t('transform.skewY'), 'skewIcon', '°', 5)}
      <div class="row"><span class="row-label">${icon('apply')}<span>${escapeHtml(t('transform.each'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-transform-each ${tr.each ? 'checked' : ''}/><span class="switch"></span></label></span></div>
    </div>
    <div class="panel-actions"><button class="button small" data-transform-reset>${icon('refresh')}<span>${escapeHtml(t('transform.reset'))}</span></button><button class="button small primary" data-command="applyTransform" ${none ? 'disabled' : ''}>${icon('check')}<span>${escapeHtml(t('transform.apply'))}</span></button></div>`;
  const quick = gridButtons([
    ['flipH', 'flipH', t('action.flipH'), none], ['flipV', 'flipV', t('action.flipV'), none], ['rotateCCW', 'rotateCCW', t('action.rotateCCW'), none], ['rotateCW', 'rotateCW', t('action.rotateCW'), none],
    ['bakeTransform', 'apply', t('action.bakeTransform'), none], ['clearTransform', 'clearTransform', t('action.clearTransform'), none], ['centerOnPage', 'target', t('action.centerOnPage'), none], ['fitPageToSelection', 'pageFit', t('action.fitPageToSelection'), none],
  ], 4);
  return [
    `<p class="muted small-note">${escapeHtml(n ? t('status.selected', { n }) : t('align.none'))}</p>`,
    section('alignLeft', t('align.align'), `<div class="form-rows compact">${relative}</div>${align}`),
    section('distHGap', t('align.distribute'), dist),
    section('rotateCW', t('align.quick'), quick),
    section('transformIcon', t('align.transform'), transform),
  ].join('');
}

function xmlBody(app) {
  const doc = app.docShown();
  if (!doc) return hint('info', t('panel.noDocument'));
  const el = doc.selection.length === 1 ? doc.selection[0] : null;
  const target = el ?? (doc.selection.length ? null : doc.svg);
  if (!target) return hint('info', t('xml.many'));
  const attrs = [...target.attributes].filter((a) => !a.name.startsWith('xmlns'));
  const path = [];
  for (let e = target; e && e !== doc.svg.parentElement; e = e.parentElement) path.unshift(e);
  const crumbs = path.map((e) => `<button class="crumb ${e === target ? 'current' : ''}" data-obj="${app.objKey(e)}">${icon(tagIcon(e), 'icon tiny')}<span>${escapeHtml(e === doc.svg ? 'svg' : e.localName)}${e.id ? `#${escapeHtml(e.id)}` : ''}</span></button>`).join('<span class="crumb-sep">›</span>');
  const rows = attrs.map((a) => `<div class="xml-row">
      <code class="xml-name" title="${escapeHtml(a.namespaceURI ?? '')}">${escapeHtml(a.name)}</code>
      ${a.value.length > 60 || a.name === 'd' || a.name === 'style' || a.name === 'points' ? `<textarea class="xml-value" data-xml-attr="${escapeHtml(a.name)}" rows="${Math.min(6, Math.ceil(a.value.length / 34))}" spellcheck="false">${escapeHtml(a.value)}</textarea>` : `<input class="xml-value" data-xml-attr="${escapeHtml(a.name)}" value="${escapeHtml(a.value)}" spellcheck="false"/>`}
      <button class="icon-button mini" data-xml-remove="${escapeHtml(a.name)}" title="${escapeHtml(t('xml.remove'))}">${icon('close')}</button>
    </div>`).join('');
  const kids = [...target.children].length;
  const text = ['text', 'tspan', 'textPath', 'title', 'desc', 'style'].includes(target.localName) && ![...target.children].some((c) => c.localName !== 'tspan') ? '' : '';
  return `<div class="xml-crumbs">${crumbs}</div>
    <div class="xml-head">${icon(tagIcon(target))}<b>&lt;${escapeHtml(target.localName)}&gt;</b><span class="muted">${escapeHtml(t('xml.children', { n: kids }))}</span></div>
    <div class="xml-list">${rows || hint('info', t('xml.noAttributes'))}</div>
    <form class="xml-add" data-xml-add><input name="name" placeholder="${escapeHtml(t('xml.name'))}" spellcheck="false"/><input name="value" placeholder="${escapeHtml(t('xml.value'))}" spellcheck="false"/><button class="icon-button" type="submit" title="${escapeHtml(t('xml.add'))}">${icon('plus')}</button></form>
    ${text}<p class="muted small-note">${escapeHtml(t('xml.note'))}</p>`;
}

function swatchesBody(app) {
  const doc = app.docShown();
  const s = app.settings();
  const swatch = (c, extra = '') => `<button class="swatch" data-swatch="${escapeHtml(c)}" style="--c:${escapeHtml(c)}" title="${escapeHtml(`${c}\n${t('swatch.tip')}`)}" ${extra}></button>`;
  const used = doc ? app.documentColors() : [];
  const mine = s.swatches;
  return [
    section('swatches', t('swatch.document', { n: used.length }), used.length ? `<div class="swatch-grid">${used.map((c) => swatch(c)).join('')}</div>` : hint('info', t('swatch.noneUsed'))),
    section('star', t('swatch.mine', { n: mine.length }), `${mine.length ? `<div class="swatch-grid">${mine.map((c) => `<span class="swatch-wrap">${swatch(c)}<button class="swatch-remove" data-swatch-remove="${escapeHtml(c)}" title="${escapeHtml(t('swatch.remove'))}">×</button></span>`).join('')}</div>` : hint('info', t('swatch.noneMine'))}
      <div class="panel-actions"><button class="button small" data-swatch-add="fill" ${doc?.selection.length ? '' : 'disabled'}>${icon('plus')}<span>${escapeHtml(t('swatch.addFill'))}</span></button><button class="button small" data-swatch-add="used" ${used.length ? '' : 'disabled'}>${icon('copy')}<span>${escapeHtml(t('swatch.addUsed'))}</span></button>${mine.length ? `<button class="button small danger" data-swatch-clear>${icon('trash')}<span>${escapeHtml(t('swatch.clear'))}</span></button>` : ''}</div>`),
    section('palette', t('swatch.palette'), `<div class="swatch-grid">${app.palette().map((c) => swatch(c)).join('')}</div>`),
  ].join('');
}

function historyBody(app) {
  const doc = app.docShown();
  if (!doc) return hint('info', t('panel.noDocument'));
  const h = doc.history;
  const rows = h.steps.map((step, i) => `<button class="history-row ${i === h.index ? 'current' : ''} ${i > h.index ? 'future' : ''}" data-history="${i}">${icon(i === 0 ? 'fileNew' : app.historyIcon(step.label))}<span>${escapeHtml(app.historyLabel(step.label))}</span><small>${escapeHtml(new Date(step.at).toLocaleTimeString())}</small></button>`).reverse().join('');
  return toolRow([['data-command="undo"', 'undo', t('action.undo'), false, !h.canUndo], ['data-command="redo"', 'redo', t('action.redo'), false, !h.canRedo]]) + `<div class="history-list">${rows}</div><p class="muted small-note">${escapeHtml(t('history.note', { n: h.limit }))}</p>`;
}

// ───────────────────────── bottom

/** The source editor's controls (in the bottom panel's header or the split pane's). */
function sourceControls(s) {
  return `<span class="source-state" data-source-state></span>
    <label class="small-check" title="${escapeHtml(t('source.liveTip'))}"><input type="checkbox" data-source-live ${s.sourceLive !== false ? 'checked' : ''}/><span>${escapeHtml(t('source.live'))}</span></label>
    <button class="small-button" data-source="format" title="${escapeHtml(t('source.formatTip'))}">${icon('htmlFormat')}<span>${escapeHtml(t('source.format'))}</span></button>
    <button class="small-button" data-source="reload" title="${escapeHtml(t('source.reloadTip'))}">${icon('refresh')}<span>${escapeHtml(t('source.reload'))}</span></button>
    <button class="small-button primary-ish" data-source="apply" title="${escapeHtml(t('source.applyTip'))}">${icon('check')}<span>${escapeHtml(t('source.apply'))}</span></button>`;
}

/** The split view's right pane: the SVG source of the shown drawing (the bottom panel then has no source tab). */
export function renderSplitSource(app, host) {
  const s = app.settings();
  const keep = host.querySelector('#source-host');
  if (!s.splitView) {
    if (keep) app.parkSource(keep);
    host.innerHTML = '';
    return;
  }
  host.innerHTML = `<div class="panel-header panel-tabbar split-source-head">
      <div class="ptabs"><span class="ptab active split-source-title">${icon('codeFile')}<span class="ptab-name">${escapeHtml(t('panel.source'))}</span></span></div>
      <span class="ptab-extra">${sourceControls(s)}</span>
      <button class="icon-button panel-collapse" data-command="splitView" title="${escapeHtml(t('action.splitViewOff'))}" aria-label="${escapeHtml(t('action.splitViewOff'))}">${icon('close')}</button>
    </div><div class="panel-body source-body"></div>`;
  host.querySelector('.source-body').appendChild(keep ?? app.sourceHost());
  app.sourceShown();
}

export function renderBottom(app, host) {
  const s = app.settings();
  // In the split view the source is in the right pane: the bottom panel shows only problems and the log.
  const tabs = s.splitView ? BOTTOM_TABS.filter(([id]) => id !== 'source') : BOTTOM_TABS;
  if (!s.bottomOpen) {
    // Folded: a thin bar with the tabs (a click opens the panel at that tab) and the unfold button.
    host.innerHTML = `<div class="panel-header panel-tabbar folded" data-panel-head="bottom">${BOTTOM_TITLE()}<div class="ptabs" role="tablist" aria-label="${escapeHtml(t('panel.bottom'))}">${tabs.map((tab) => tabButton('bottom', tab, '', { problems: app.state.problems.length }, 'data-panel-open')).join('')}</div>${foldButton('bottom', false)}</div>`;
    return;
  }
  const problems = app.state.problems;
  const counts = { problems: problems.length, log: app.state.log.length };
  const tab = s.splitView && s.bottomTab === 'source' ? 'problems' : s.bottomTab;
  let extra = '';
  if (tab === 'problems') {
    const errors = problems.filter((p) => p.severity === 'error').length;
    const warnings = problems.filter((p) => p.severity === 'warning').length;
    extra = `<span class="problem-counts">${icon('error', 'icon tiny')}${errors} ${icon('warning', 'icon tiny')}${warnings} ${icon('info', 'icon tiny')}${problems.length - errors - warnings}</span>`;
  } else if (tab === 'log') extra = `<button class="small-button" data-log="clear">${icon('clearHistory')}<span>${escapeHtml(t('log.clear'))}</span></button>`;
  else extra = sourceControls(s);
  if (tab === 'source') {
    // The source editor lives for the whole run; only the header is drawn again.
    const keep = host.querySelector('#source-host');
    host.innerHTML = head('bottom', tabs, tab, counts, extra) + '<div class="panel-body source-body"></div>';
    host.querySelector('.source-body').appendChild(keep ?? app.sourceHost());
    app.sourceShown();
    return;
  }
  const keep = host.querySelector('#source-host');
  if (keep) app.parkSource(keep);
  const body = tab === 'problems' ? problemsBody(app) : logBody(app);
  host.innerHTML = head('bottom', tabs, tab, counts, extra) + `<div class="panel-body">${body}</div>`;
}

function problemsBody(app) {
  const problems = app.state.problems;
  if (!problems.length) return hint('check', t(app.activeDoc() ? 'problems.none' : 'problems.noDoc'));
  return `<div class="problem-list">${problems.map((p, i) => `<button class="problem-row ${p.severity}" data-problem="${i}">${icon(p.severity === 'error' ? 'error' : p.severity === 'warning' ? 'warning' : 'info')}<span class="problem-text">${escapeHtml(t(`problem.${p.code}`, p.params))}</span><small>${escapeHtml(p.where ?? '')}</small></button>`).join('')}</div>`;
}

function logBody(app) {
  const log = app.state.log;
  if (!log.length) return hint('info', t('log.empty'));
  return `<div class="log-list">${[...log].reverse().map((e) => `<div class="log-row ${e.kind}">${icon(e.kind === 'error' ? 'error' : e.kind === 'success' ? 'check' : e.kind === 'warning' ? 'warning' : 'info')}<time>${escapeHtml(new Date(e.at).toLocaleTimeString())}</time><span>${escapeHtml(e.text)}</span></div>`).join('')}</div>`;
}

export { baseName };
