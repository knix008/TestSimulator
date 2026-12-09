// HTML of the side panels. Left: pages, layers, assets. Right: Design (properties of the selection),
// Prototype (interactions, flows), Inspect (code and measurements), Comments, Version history.
// Bottom: the local variables table. Controls carry data-set="<field path>" (a value changed) or
// data-act="<action>" (a button); app.js handles both, so these functions only draw.
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { BLEND_MODES, FRAME_LIKE, childrenOf, components, variantAxes, statistics } from '../design/model.js';
import { paintSwatchColor, toHex, visiblePaints, documentColors, contrastRatio } from '../design/paint.js';
import { FONT_WEIGHTS, WEIGHT_NAMES, FALLBACK_FONTS } from '../design/text.js';
import { groupedStyles } from '../design/styles.js';
import { collectionById, resolveVariable, variablesIn } from '../design/variables.js';
import { ACTIONS, DEVICES, EASINGS, OVERLAY_POSITIONS, TRANSITIONS, TRIGGERS, DIRECTIONS, topFrames, FRAME_PRESETS } from '../design/prototype.js';
import { CODE_LANGUAGES, codeFor, cssProperties } from '../design/inspect.js';
import { instanceProperties, instanceVariantChoices } from '../design/components.js';
import { splitRef } from '../design/resolve.js';
import { CONTROL_KINDS, panelCandidates } from '../design/controls.js';

export const LAYER_ICONS = {
  FRAME: 'frameLayer', GROUP: 'groupLayer', SECTION: 'sectionLayer', COMPONENT: 'componentLayer', COMPONENT_SET: 'componentSetLayer', INSTANCE: 'instanceLayer',
  BOOLEAN: 'booleanLayer', RECTANGLE: 'rectangleLayer', ELLIPSE: 'ellipseLayer', LINE: 'lineLayer', ARROW: 'arrowTool', POLYGON: 'polygonTool', STAR: 'starTool',
  VECTOR: 'vectorLayer', TEXT: 'textLayer', SLICE: 'sliceLayer',
};

export const layerIcon = (n) => (n.isMask ? 'maskLayer' : n.type === 'RECTANGLE' && n.fills?.some((f) => f.type === 'image') ? 'imageLayer' : n.type === 'FRAME' && n.layoutMode && n.layoutMode !== 'none' ? (n.layoutMode === 'vertical' ? 'autoLayoutV' : 'autoLayoutH') : LAYER_ICONS[n.type] ?? 'dot');

const num = (v, d = 2) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v) * 10 ** d) / 10 ** d));

// ───────────────────────── small controls

const field = (t, label, path, value, { type = 'num', glyph = null, title = '', step = 1, min = null, max = null, mixed = false, suffix = '', bind = null } = {}) => `
  <label class="dz-field ${glyph ? 'with-icon' : ''}" title="${h(type === 'num' || type === 'percent' ? `${title || label}
${t('design.numberHint')}` : title || label)}">
    ${glyph ? icon(glyph, 'icon tiny') : `<span class="dz-field-label">${h(label)}</span>`}
    <input type="text" inputmode="${type === 'num' ? 'decimal' : 'text'}" data-set="${h(path)}" data-type="${type}" data-step="${step}"${min !== null ? ` data-min="${min}"` : ''}${max !== null ? ` data-max="${max}"` : ''} value="${mixed ? '' : h(type === 'num' ? num(value) : value ?? '')}" placeholder="${mixed ? h(t('design.mixed')) : ''}" aria-label="${h(label)}" />${suffix ? `<span class="dz-suffix">${h(suffix)}</span>` : ''}
    ${type === 'num' || type === 'percent' ? `<span class="dz-spin"><button type="button" tabindex="-1" data-spin="1" title="${h(t('design.stepUp'))}">${icon('chevronUp')}</button><button type="button" tabindex="-1" data-spin="-1" title="${h(t('design.stepDown'))}">${icon('chevronDown')}</button></span>` : ''}
    ${bind ? `<button class="dz-bind ${bind.bound ? 'bound' : ''}" data-act="bindVariable" data-field="${h(bind.field)}" data-vtype="${h(bind.vtype)}" title="${h(bind.bound ? t('design.boundTo', { name: bind.bound }) : t('design.bindVariable'))}">${icon('variableBind', 'icon tiny')}</button>` : ''}
  </label>`;

// Every list shows an icon: an option's own (third item), one named after its value, else the list's `icon`.
const select = (path, value, options, { title = '', cls = '', icon: listIcon = 'list' } = {}) => `<select class="dz-select ${cls}" data-set="${h(path)}" data-type="text" data-icon="${h(listIcon)}" title="${h(title)}" aria-label="${h(title)}">${options.map(([v, label, ic]) => `<option value="${h(v)}"${ic ? ` data-icon="${h(ic)}"` : ''} ${String(v) === String(value) ? 'selected' : ''}>${h(label)}</option>`).join('')}</select>`;

const iconToggle = (t, act, glyph, title, { active = false, arg = '', disabled = false } = {}) => `<button class="icon-button dz-toggle ${active ? 'active' : ''}" data-act="${h(act)}" data-arg="${h(arg)}" title="${h(title)}" aria-label="${h(title)}" aria-pressed="${active}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;

const segmented = (path, value, options) => `<div class="segmented small dz-seg">${options.map(([v, glyph, title]) => `<button class="segment ${String(value) === String(v) ? 'active' : ''}" data-set-value="${h(v)}" data-set="${h(path)}" data-type="text" title="${h(title)}" aria-label="${h(title)}">${icon(glyph, 'icon tiny')}</button>`).join('')}</div>`;

const section = (t, id, glyph, title, body, { actions = '', collapsed = false, empty = false } = {}) => `
  <section class="dz-section ${collapsed ? 'collapsed' : ''} ${empty ? 'empty' : ''}" data-section="${h(id)}">
    <header class="dz-section-head"><button class="dz-section-title" data-act="toggleSection" data-arg="${h(id)}" title="${h(title)}">${icon(glyph, 'icon tiny')}<span>${h(title)}</span></button><span class="dz-section-actions">${actions}</span></header>
    ${collapsed || empty ? '' : `<div class="dz-section-body">${body}</div>`}
  </section>`;

/** The layers inside the selected groups (not the groups or frames themselves), or null when no group is selected. */
export function groupLeaves(sel) {
  if (!sel.some((n) => n.type === 'GROUP' || n.type === 'BOOLEAN')) return null;
  const out = [];
  const visit = (n) => { if (n.children?.length && (n.type === 'GROUP' || n.type === 'BOOLEAN' || FRAME_LIKE.has(n.type))) { if (FRAME_LIKE.has(n.type) && n.type !== 'SECTION') out.push(n); n.children.forEach(visit); } else out.push(n); };
  for (const n of sel) visit(n);
  return out;
}

/** Fill, text and stroke of the layers in a group, edited together. */
function groupContentsHtml(t, kids) {
  const solidHex = (n, list) => { const p = (n[list] ?? []).find((x) => x.visible !== false && x.type === 'solid'); return p ? toHex(p.color).replace('#', '') : null; };
  const common = (values) => { const vals = values.filter((x) => x !== null && x !== undefined); return vals.length && vals.every((x) => String(x) === String(vals[0])) ? vals[0] : null; };
  const shapes = kids.filter((n) => n.type !== 'TEXT' && n.type !== 'LINE' && n.type !== 'ARROW');
  const texts = kids.filter((n) => n.type === 'TEXT');
  const fill = common(shapes.map((n) => solidHex(n, 'fills')));
  const stroke = common(kids.map((n) => solidHex(n, 'strokes')));
  const weight = common(kids.filter((n) => n.strokes?.length).map((n) => n.strokeWeight));
  const textColor = common(texts.map((n) => solidHex(n, 'fills')));
  const size = common(texts.map((n) => n.fontSize));
  const family = common(texts.map((n) => n.fontFamily));
  const radius = common(shapes.filter((n) => 'cornerRadius' in n).map((n) => n.cornerRadius));
  const hex = (path, value, label) => `<label class="dz-field with-icon dz-group-color" title="${h(label)}"><span class="dz-swatch-mini" style="background:${value ? `#${h(value)}` : 'transparent'}"></span><input type="text" data-set="${h(path)}" data-type="color" value="${h(value ?? '')}" placeholder="${h(t('design.mixed'))}" aria-label="${h(label)}"/></label>`;
  return `<p class="dz-hint">${icon('info', 'icon tiny')} ${h(t('group.contentsHint'))}</p>
    ${shapes.length ? `<div class="dz-row"><span class="dz-label">${h(t('group.fill'))}</span>${hex('children:fill', fill, t('group.fill'))}</div>
    <div class="dz-row"><span class="dz-label">${h(t('design.radius'))}</span>${field(t, '', 'children:cornerRadius', radius, { glyph: 'cornerRadius', mixed: radius === null, title: t('design.radius'), min: 0 })}</div>` : ''}
    <div class="dz-row"><span class="dz-label">${h(t('group.stroke'))}</span>${hex('children:stroke', stroke, t('group.stroke'))}${field(t, '', 'children:strokeWeight', weight, { glyph: 'lineWeight', mixed: weight === null, title: t('group.strokeWeight'), min: 0 })}</div>
    ${texts.length ? `<div class="dz-row"><span class="dz-label">${h(t('group.textColor'))}</span>${hex('children:textColor', textColor, t('group.textColor'))}${field(t, '', 'children:fontSize', size, { glyph: 'font', mixed: size === null, title: t('text.size'), min: 1 })}</div>
    <div class="dz-row"><span class="dz-label">${h(t('text.font'))}</span><input class="dz-font" type="text" data-set="children:fontFamily" data-type="text" value="${h(family ?? '')}" placeholder="${h(t('design.mixed'))}" aria-label="${h(t('text.font'))}"/></div>` : ''}`;
}

/** A paint row: swatch, hex (or kind), opacity, eye, remove. */
function paintRow(t, listPath, paint, i, images) {
  const swatch = paintSwatchColor(paint);
  const imageSrc = paint.type === 'image' ? images?.[paint.imageId]?.src ?? images?.[paint.imageId] : null;
  const kind = paint.type === 'solid' ? `<input class="dz-hex" type="text" data-set="${h(`${listPath}.${i}.color`)}" data-type="color" value="${h(toHex(paint.color).replace('#', ''))}" aria-label="${h(t('design.color'))}" />` : `<span class="dz-paint-kind">${h(t(`paint.${paint.type}`))}</span>`;
  return `<div class="dz-paint ${paint.visible === false ? 'hidden-paint' : ''}">
    <button class="dz-swatch" data-act="editPaint" data-arg="${h(`${listPath}.${i}`)}" title="${h(t('design.editPaint'))}" style="${imageSrc ? `background-image:url('${h(imageSrc)}');background-size:cover` : `background:${h(swatch)}`}"></button>
    ${kind}
    <input class="dz-opacity" type="text" data-set="${h(`${listPath}.${i}.opacity`)}" data-type="percent" value="${Math.round((paint.opacity ?? 1) * 100)}" aria-label="${h(t('design.opacity'))}" /><span class="dz-suffix">%</span>
    <button class="icon-button" data-act="togglePaint" data-arg="${h(`${listPath}.${i}`)}" title="${h(t(paint.visible === false ? 'design.show' : 'design.hide'))}">${icon(paint.visible === false ? 'eyeOff' : 'eye', 'icon tiny')}</button>
    <button class="icon-button" data-act="removePaint" data-arg="${h(`${listPath}.${i}`)}" title="${h(t('design.remove'))}">${icon('minus', 'icon tiny')}</button>
  </div>`;
}

// ───────────────────────── left: pages and layers

export function pagesHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const collapsed = api.settings().pagesCollapsed;
  return `<div class="dz-pages ${collapsed ? 'collapsed' : ''}">
    <div class="dz-subhead"><button class="dz-section-title" data-act="togglePages" title="${h(t('panel.pages'))}">${icon(collapsed ? 'caretRight' : 'caretDown', 'icon tiny')}<span>${h(t('panel.pages'))}</span><span class="count">${tab.doc.pages.length}</span></button>
      <button class="icon-button" data-act="addPage" title="${h(t('action.addPage'))}">${icon('plus', 'icon tiny')}</button></div>
    ${collapsed ? '' : `<div class="dz-page-list" role="listbox" aria-label="${h(t('panel.pages'))}">${tab.doc.pages.map((p) => `<div class="dz-page ${p.id === tab.view.pageId ? 'active' : ''}" data-page="${h(p.id)}" role="option" aria-selected="${p.id === tab.view.pageId}" title="${h(p.name)}">${icon(p.id === tab.view.pageId ? 'check' : 'pagesPanel', 'icon tiny')}<span class="dz-page-name">${h(p.name)}</span></div>`).join('')}</div>`}
  </div>`;
}

/** The layer tree of the current page: top layer first (like the stacking order seen). */
export function layersHtml(api, resolvedIndex) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const page = tab.page;
  const selected = new Set(api.selection());
  const expanded = api.expanded();
  const query = (api.layerQuery() ?? '').trim().toLowerCase();
  // Ancestors of the selection are open, so the selected rows show.
  const forced = new Set();
  for (const ref of selected) for (let n = resolvedIndex.get(ref)?._parent; n; n = n._parent) forced.add(n._ref);
  const rows = [];
  const visit = (n, depth) => {
    const kids = [...(n.children ?? [])].reverse();
    const open = expanded.has(n._ref) || forced.has(n._ref) || Boolean(query);
    const match = !query || String(n.name ?? '').toLowerCase().includes(query) || (n.type === 'TEXT' && String(n.characters ?? '').toLowerCase().includes(query));
    if (match) {
      const inInstance = splitRef(n._ref).inInstance;
      rows.push(`<div class="dz-layer ${selected.has(n._ref) ? 'selected' : ''} ${n.visible === false ? 'hidden-layer' : ''} ${n.locked ? 'locked' : ''} ${inInstance ? 'in-instance' : ''} type-${n.type.toLowerCase()}" data-layer="${h(n._ref)}" style="--depth:${depth}" title="${h(n.name)}" draggable="${inInstance ? 'false' : 'true'}">
        ${kids.length && n.type !== 'BOOLEAN' || (n.type === 'BOOLEAN' && kids.length) ? `<button class="dz-caret" data-act="toggleLayer" data-arg="${h(n._ref)}" aria-label="${h(t(open ? 'layers.collapse' : 'layers.expand'))}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}</button>` : '<span class="dz-caret"></span>'}
        ${icon(layerIcon(n), 'icon tiny dz-layer-icon')}
        <span class="dz-layer-name">${h(n.name || n.type)}</span>
        <span class="dz-layer-tools">
          <button class="icon-button" data-act="toggleLock" data-arg="${h(n._ref)}" title="${h(t(n.locked ? 'layers.unlock' : 'layers.lock'))}">${icon(n.locked ? 'lock' : 'unlock', 'icon tiny')}</button>
          <button class="icon-button" data-act="toggleVisible" data-arg="${h(n._ref)}" title="${h(t(n.visible === false ? 'layers.show' : 'layers.hide'))}">${icon(n.visible === false ? 'eyeOff' : 'eye', 'icon tiny')}</button>
        </span>
      </div>`);
    }
    if (open || query) for (const c of kids) visit(c, depth + 1);
  };
  const roots = [...api.resolved()].reverse();
  for (const r of roots) visit(r, 0);
  return `<div class="dz-layers-head dz-subhead"><span class="dz-section-title">${icon('layersPanel', 'icon tiny')}<span>${h(t('panel.layers'))}</span></span>
      <label class="search-box small" title="${h(t('layers.search'))}">${icon('search', 'icon tiny')}<input type="search" id="layer-search" value="${h(api.layerQuery())}" placeholder="${h(t('layers.search'))}" aria-label="${h(t('layers.search'))}" /></label>
      <button class="icon-button" data-act="collapseLayers" title="${h(t('layers.collapseAll'))}">${icon('collapseAll', 'icon tiny')}</button></div>
    <div class="dz-layer-list" role="tree" aria-label="${h(t('panel.layers'))}">${rows.join('') || `<p class="panel-hint">${icon('info')}<span>${h(t(query ? 'layers.noMatch' : 'layers.empty'))}</span></p>`}</div>
    <div class="dz-page-colors">${h(page.name)}</div>`;
}

// ───────────────────────── left: assets

export function assetsHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const doc = tab.doc;
  const query = (api.assetQuery() ?? '').trim().toLowerCase();
  const match = (name) => !query || String(name).toLowerCase().includes(query);
  const local = components(doc).filter((c) => match(c.node.name) || match(c.set?.name ?? ''));
  const bySet = new Map();
  for (const c of local) { const key = c.set ? c.set.id : c.node.id; if (!bySet.has(key)) bySet.set(key, { set: c.set, items: [] }); bySet.get(key).items.push(c.node); }
  const tile = (comp, setName = null, lib = null) => `<button class="dz-asset" data-act="insertComponent" data-arg="${h(comp.id)}" draggable="true" data-drag-component="${h(comp.id)}" title="${h(`${setName ? `${setName} / ` : ''}${comp.name}${lib ? ` — ${lib}` : ''}`)}">
      <span class="dz-asset-thumb">${api.thumbnail(comp)}</span><span class="dz-asset-name">${h(comp.name.replace(/^.*\//, ''))}</span></button>`;
  const singles = [...bySet.values()].filter((g) => !g.set);
  const sets = [...bySet.values()].filter((g) => g.set);
  const libs = (doc.libraries ?? []).map((lib) => {
    const comps = (lib.components ?? []).filter((c) => match(c.name) || match(c.setName ?? ''));
    return `<div class="dz-asset-group"><div class="dz-asset-group-title">${icon('library', 'icon tiny')}<span>${h(lib.name)}</span><span class="count">${comps.length}</span>
      <button class="icon-button" data-act="removeLibrary" data-arg="${h(lib.id)}" title="${h(t('assets.removeLibrary'))}">${icon('trash', 'icon tiny')}</button></div>
      <div class="dz-asset-grid">${comps.map((c) => tile(c, c.setName, lib.name)).join('')}</div></div>`;
  }).join('');
  const styleList = (type, glyph) => {
    const groups = groupedStyles(doc, type);
    const rows = groups.flatMap((g) => g.styles).filter((s) => match(s.name));
    if (!rows.length) return '';
    return `<div class="dz-asset-group"><div class="dz-asset-group-title">${icon(glyph, 'icon tiny')}<span>${h(t(`styles.${type}`))}</span><span class="count">${rows.length}</span></div>
      ${rows.map((s) => `<div class="dz-style-row" data-style-id="${h(s.id)}" title="${h(s.description || s.name)}">${styleSwatch(s)}<span>${h(s.name)}</span><button class="icon-button" data-act="applyStyle" data-arg="${h(s.id)}" title="${h(t('styles.apply'))}">${icon('check', 'icon tiny')}</button><button class="icon-button" data-act="editStyle" data-arg="${h(s.id)}" title="${h(t('styles.edit'))}">${icon('edit', 'icon tiny')}</button><button class="icon-button" data-act="deleteStyle" data-arg="${h(s.id)}" title="${h(t('styles.delete'))}">${icon('trash', 'icon tiny')}</button></div>`).join('')}</div>`;
  };
  return `<div class="dz-subhead"><span class="dz-section-title">${icon('assetsPanel', 'icon tiny')}<span>${h(t('panel.assets'))}</span></span>
      <label class="search-box small" title="${h(t('assets.search'))}">${icon('search', 'icon tiny')}<input type="search" id="asset-search" value="${h(api.assetQuery())}" placeholder="${h(t('assets.search'))}" aria-label="${h(t('assets.search'))}" /></label>
      <button class="icon-button" data-act="libraries" title="${h(t('assets.libraries'))}">${icon('library', 'icon tiny')}</button></div>
    <div class="dz-assets">
      <div class="dz-asset-group"><div class="dz-asset-group-title">${icon('componentLayer', 'icon tiny')}<span>${h(t('assets.local'))}</span><span class="count">${local.length}</span></div>
        ${local.length ? `${sets.map(({ set, items }) => `<div class="dz-asset-sub">${icon('componentSetLayer', 'icon tiny')}<span>${h(set.name)}</span></div><div class="dz-asset-grid">${items.map((c) => tile(c, set.name)).join('')}</div>`).join('')}<div class="dz-asset-grid">${singles.map((g) => tile(g.items[0])).join('')}</div>` : `<p class="panel-hint">${icon('info')}<span>${h(t('assets.noComponents'))}</span></p>`}
      </div>
      ${libs}
      ${styleList('paint', 'styleColor')}${styleList('text', 'styleText')}${styleList('effect', 'styleEffect')}${styleList('grid', 'styleGrid')}
    </div>`;
}

export function styleSwatch(style) {
  const v = style.value;
  if (style.type === 'paint') { const p = (v ?? []).find((x) => x.visible !== false); return `<span class="dz-style-swatch" style="background:${h(p ? paintSwatchColor(p) : 'transparent')}"></span>`; }
  if (style.type === 'text') return `<span class="dz-style-swatch text">Ag</span>`;
  if (style.type === 'effect') return `<span class="dz-style-swatch effect">${icon('effectShadow', 'icon tiny')}</span>`;
  return `<span class="dz-style-swatch grid">${icon('layoutGrid', 'icon tiny')}</span>`;
}

// ───────────────────────── right: Design

export function designHtml(api, sel, resolvedIndex) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const doc = tab.doc;
  const collapsed = api.collapsedSections();
  const sec = (id, glyph, title, body, opts = {}) => section(t, id, glyph, title, body, { ...opts, collapsed: collapsed.has(id) });
  if (!sel.length) return pageDesignHtml(api, sec);
  const first = sel[0];
  const all = (fn) => sel.every(fn);
  const same = (key) => sel.every((n) => JSON.stringify(n[key]) === JSON.stringify(first[key]));
  const v = (key) => (same(key) ? first[key] : undefined);
  const out = [];
  const inInstance = sel.some((n) => splitRef(n._ref).inInstance);
  // Header: kind and name, component actions.
  out.push(`<div class="dz-head">${icon(layerIcon(first), 'icon')}<input class="dz-name" type="text" data-set="name" data-type="text" value="${h(sel.length === 1 ? first.name : '')}" placeholder="${h(sel.length > 1 ? t('design.layersSelected', { count: sel.length }) : '')}" aria-label="${h(t('design.name'))}" ${sel.length > 1 ? 'disabled' : ''}/>
    ${sel.length === 1 && first.type === 'INSTANCE' ? `${iconToggle(t, 'gotoMain', 'componentGoto', t('component.gotoMain'))}${iconToggle(t, 'resetInstance', 'componentReset', t('component.reset'))}${iconToggle(t, 'detachInstance', 'componentDetach', t('component.detach'))}` : ''}
    ${sel.length === 1 && FRAME_LIKE.has(first.type) && first.type !== 'COMPONENT' && first.type !== 'COMPONENT_SET' && first.type !== 'INSTANCE' && !inInstance ? iconToggle(t, 'createComponent', 'componentCreate', t('component.create')) : ''}
  </div>`);
  // Instance: variant and component properties.
  if (sel.length === 1 && first.type === 'INSTANCE' && !first._missing) {
    const stored = api.storedOf(first._ref);
    const choices = stored ? instanceVariantChoices(doc, { ...stored, mainId: first._main ?? stored.mainId }) : [];
    const props = stored ? instanceProperties(doc, { ...stored, mainId: first._main ?? stored.mainId }) : [];
    const rows = [
      `<div class="dz-row"><span class="dz-label">${icon('componentLayer', 'icon tiny')}${h(first._componentName ?? '')}</span><button class="button small" data-act="swapInstance" title="${h(t('component.swap'))}">${icon('componentSwap', 'icon tiny')}<span>${h(t('component.swap'))}</span></button></div>`,
      ...choices.map((c) => `<div class="dz-row"><span class="dz-label">${h(c.name)}</span>${select(`variant:${c.name}`, c.value, c.values.map((x) => [x, x]), { title: c.name })}</div>`),
      ...props.map((p) => {
        if (p.type === 'boolean') return `<div class="dz-row"><span class="dz-label">${h(p.name)}</span><label class="dz-switch"><input type="checkbox" data-set="prop:${h(p.id)}" data-type="bool" ${p.value ? 'checked' : ''}/><span></span></label></div>`;
        if (p.type === 'text') return `<div class="dz-row"><span class="dz-label">${h(p.name)}</span><input type="text" data-set="prop:${h(p.id)}" data-type="text" value="${h(p.value ?? '')}"/></div>`;
        if (p.type === 'instanceSwap') return `<div class="dz-row"><span class="dz-label">${h(p.name)}</span>${select(`prop:${p.id}`, p.value ?? '', components(doc).map((c) => [c.node.id, c.set ? `${c.set.name} / ${c.node.name}` : c.node.name]), { title: p.name })}</div>`;
        return '';
      }),
    ];
    out.push(sec('instance', 'instanceLayer', t('design.instance'), rows.join('')));
  }
  // Component: description and properties.
  if (sel.length === 1 && (first.type === 'COMPONENT' || first.type === 'COMPONENT_SET') && !inInstance) {
    const owner = api.storedOf(first._ref);
    const defs = Object.entries(owner?.propertyDefs ?? {});
    const axes = first.type === 'COMPONENT_SET' ? variantAxes(owner) : [];
    out.push(sec('component', 'componentLayer', t('design.component'), `
      <textarea class="dz-text" data-set="description" data-type="text" placeholder="${h(t('component.description'))}" rows="2">${h(owner?.description ?? '')}</textarea>
      ${axes.map((a) => `<div class="dz-row"><span class="dz-label">${icon('componentSetLayer', 'icon tiny')}${h(a.name)}</span><span class="dz-value">${h(a.values.join(', '))}</span></div>`).join('')}
      ${defs.map(([id, d]) => `<div class="dz-row"><span class="dz-label">${icon(d.type === 'boolean' ? 'check' : d.type === 'text' ? 'textLayer' : 'componentSwap', 'icon tiny')}${h(d.name)}</span><span class="dz-value">${h(String(d.default ?? ''))}</span><button class="icon-button" data-act="removeProperty" data-arg="${h(id)}" title="${h(t('design.remove'))}">${icon('minus', 'icon tiny')}</button></div>`).join('')}
      <div class="dz-buttons">${first.type === 'COMPONENT_SET' ? `<button class="button small" data-act="addVariant">${icon('variantAdd', 'icon tiny')}<span>${h(t('component.addVariant'))}</span></button>` : ''}<button class="button small" data-act="addProperty">${icon('plus', 'icon tiny')}<span>${h(t('component.addProperty'))}</span></button></div>`));
  }
  // Inside a component: link a layer's text / visibility / instance to a property.
  if (sel.length === 1 && !inInstance && api.propertyOwnerOf(first._ref) && first.type !== 'COMPONENT' && first.type !== 'COMPONENT_SET') {
    const owner = api.propertyOwnerOf(first._ref);
    const defs = Object.entries(owner.propertyDefs ?? {});
    const refs = api.storedOf(first._ref)?.propRefs ?? {};
    const row = (fieldName, type, label) => {
      const options = defs.filter(([, d]) => d.type === type);
      return `<div class="dz-row"><span class="dz-label">${h(label)}</span>${select(`propRef:${fieldName}`, refs[fieldName] ?? '', [['', t('component.noProperty')], ...options.map(([id, d]) => [id, d.name])], { title: label })}<button class="icon-button" data-act="newPropertyFor" data-arg="${h(fieldName)}" title="${h(t('component.newProperty'))}">${icon('plus', 'icon tiny')}</button></div>`;
    };
    out.push(sec('propLinks', 'componentCreate', t('component.properties'), [row('visible', 'boolean', t('component.propVisible')), first.type === 'TEXT' ? row('characters', 'text', t('component.propText')) : '', first.type === 'INSTANCE' ? row('mainId', 'instanceSwap', t('component.propSwap')) : ''].join('')));
  }
  // Alignment.
  out.push(`<div class="dz-align">${[['alignLeft', 'alignLeft'], ['alignCenter', 'alignCenter'], ['alignRight', 'alignRight'], ['alignTop', 'alignTop'], ['alignMiddle', 'alignMiddle'], ['alignBottom', 'alignBottom']].map(([cmd, glyph]) => `<button class="icon-button" data-command="${cmd}" title="${h(t(`action.${cmd}`))}">${icon(glyph, 'icon tiny')}</button>`).join('')}<button class="icon-button" data-command="distributeH" title="${h(t('action.distributeH'))}">${icon('distributeH', 'icon tiny')}</button><button class="icon-button" data-command="distributeV" title="${h(t('action.distributeV'))}">${icon('distributeV', 'icon tiny')}</button><button class="icon-button" data-command="tidyUp" title="${h(t('action.tidyUp'))}">${icon('tidyUp', 'icon tiny')}</button></div>`);
  // Frame presets for a frame.
  const geom = [];
  if (sel.length === 1 && first.type === 'FRAME' && !inInstance) geom.push(`<div class="dz-row">${select('preset', '', [['', t('design.framePreset')], ...FRAME_PRESETS.flatMap((g) => g.items.map(([name, w, hh]) => [`${w}x${hh}`, `${g.group} — ${name} (${w}×${hh})`]))], { title: t('design.framePreset'), cls: 'wide', icon: 'device' })}</div>`);
  const bound = (fieldName) => (sel.length === 1 && first.bound?.[fieldName] ? api.variableName(first.bound[fieldName]) : null);
  geom.push(`<div class="dz-grid2">
    ${field(t, 'X', 'x', v('x'), { mixed: !same('x'), title: t('design.x') })}${field(t, 'Y', 'y', v('y'), { mixed: !same('y'), title: t('design.y') })}
    ${field(t, 'W', 'width', v('width'), { mixed: !same('width'), title: t('design.width'), min: 0.01, bind: { field: 'width', vtype: 'number', bound: bound('width') } })}${field(t, 'H', 'height', v('height'), { mixed: !same('height'), title: t('design.height'), min: 0.01, bind: { field: 'height', vtype: 'number', bound: bound('height') } })}
    ${field(t, '', 'rotation', v('rotation'), { glyph: 'rotation', mixed: !same('rotation'), title: t('design.rotation'), suffix: '°' })}
    <div class="dz-inline">${iconToggle(t, 'toggleProportions', 'constrainProportions', t('design.constrain'), { active: all((n) => n.constrainProportions) })}${iconToggle(t, 'flipH', 'flipH', t('action.flipH'))}${iconToggle(t, 'flipV', 'flipV', t('action.flipV'))}</div>
  </div>`);
  const radiusKinds = new Set(['RECTANGLE', 'FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'POLYGON', 'STAR', 'SECTION']);
  if (all((n) => radiusKinds.has(n.type))) {
    const independent = sel.length === 1 && Array.isArray(first.cornerRadii);
    geom.push(`<div class="dz-grid2">${field(t, '', 'cornerRadius', v('cornerRadius'), { glyph: 'cornerRadius', mixed: !same('cornerRadius'), title: t('design.radius'), min: 0, bind: { field: 'cornerRadius', vtype: 'number', bound: bound('cornerRadius') } })}
      <div class="dz-inline">${iconToggle(t, 'independentCorners', 'cornersIndependent', t('design.independentCorners'), { active: independent })}${all((n) => FRAME_LIKE.has(n.type)) ? iconToggle(t, 'toggleClip', 'clipContent', t('design.clipContent'), { active: all((n) => n.clipsContent) }) : ''}</div></div>
      ${independent ? `<div class="dz-grid4">${[0, 1, 2, 3].map((i) => field(t, ['↖', '↗', '↘', '↙'][i], `cornerRadii.${i}`, first.cornerRadii[i], { title: t(`design.corner${i}`), min: 0 })).join('')}</div>` : ''}`);
  }
  if (all((n) => n.type === 'ELLIPSE')) geom.push(`<div class="dz-grid3">${field(t, t('design.arcStart'), 'arc.start', first.arc?.start ?? 0, { suffix: '°' })}${field(t, t('design.arcSweep'), 'arc.sweep', first.arc?.sweep ?? 360, { suffix: '°' })}${field(t, t('design.arcRatio'), 'arc.inner', Math.round((first.arc?.inner ?? 0) * 100), { type: 'percent', suffix: '%' })}</div>`);
  if (all((n) => n.type === 'POLYGON' || n.type === 'STAR')) geom.push(`<div class="dz-grid2">${field(t, t('design.points'), 'pointCount', v('pointCount'), { min: 3, max: 60 })}${all((n) => n.type === 'STAR') ? field(t, t('design.ratio'), 'innerRadius', Math.round((v('innerRadius') ?? 0.38) * 100), { type: 'percent', suffix: '%' }) : ''}</div>`);
  out.push(sec('layout', 'position', t('design.layout'), geom.join('')));
  // Auto layout.
  const frames = sel.filter((n) => FRAME_LIKE.has(n.type) && n.type !== 'SECTION');
  if (frames.length === sel.length) {
    const auto = all((n) => n.layoutMode === 'horizontal' || n.layoutMode === 'vertical');
    const p = first.padding ?? {};
    const body = auto ? `
      <div class="dz-row">${segmented('layoutMode', v('layoutMode'), [['vertical', 'autoLayoutV', t('auto.vertical')], ['horizontal', 'autoLayoutH', t('auto.horizontal')]])}${iconToggle(t, 'toggleWrap', 'autoLayoutWrap', t('auto.wrap'), { active: all((n) => n.layoutWrap) })}</div>
      <div class="dz-auto">
        <div class="dz-align9" title="${h(t('auto.alignment'))}">${['min', 'center', 'max'].flatMap((cy) => ['min', 'center', 'max'].map((cx) => {
          const primary = first.layoutMode === 'horizontal' ? cx : cy; const counter = first.layoutMode === 'horizontal' ? cy : cx;
          const on = (first.primaryAxisAlign === primary || (first.primaryAxisAlign === 'spaceBetween')) && first.counterAxisAlign === counter;
          return `<button class="dz-dot ${on ? 'active' : ''}" data-act="autoAlign" data-arg="${primary}:${counter}" aria-label="${h(`${primary} ${counter}`)}"></button>`;
        })).join('')}</div>
        <div class="dz-auto-fields">
          ${first.primaryAxisAlign === 'spaceBetween' ? `<span class="dz-field"><span class="dz-field-label">${icon('spacing', 'icon tiny')}</span><span class="dz-auto-text">${h(t('auto.auto'))}</span></span>` : field(t, '', 'itemSpacing', v('itemSpacing'), { glyph: 'spacing', title: t('auto.spacing'), bind: { field: 'itemSpacing', vtype: 'number', bound: bound('itemSpacing') } })}
          ${first.layoutWrap ? field(t, '', 'counterAxisSpacing', v('counterAxisSpacing'), { glyph: 'autoLayoutWrap', title: t('auto.rowGap') }) : ''}
          ${select('primaryAxisAlign', first.primaryAxisAlign === 'spaceBetween' ? 'spaceBetween' : 'packed', [['packed', t('auto.packed')], ['spaceBetween', t('auto.spaceBetween')]], { title: t('auto.distribution') })}
        </div>
      </div>
      <div class="dz-grid4">${field(t, '↑', 'padding.t', p.t, { title: t('auto.padTop'), bind: { field: 'padding.t', vtype: 'number', bound: bound('padding.t') } })}${field(t, '→', 'padding.r', p.r, { title: t('auto.padRight') })}${field(t, '↓', 'padding.b', p.b, { title: t('auto.padBottom') })}${field(t, '←', 'padding.l', p.l, { title: t('auto.padLeft') })}</div>
      <div class="dz-row dz-check"><label><input type="checkbox" data-set="strokesIncludedInLayout" data-type="bool" ${first.strokesIncludedInLayout ? 'checked' : ''}/>${h(t('auto.strokes'))}</label><label><input type="checkbox" data-set="itemReverseZIndex" data-type="bool" ${first.itemReverseZIndex ? 'checked' : ''}/>${h(t('auto.reverseZ'))}</label></div>` : '';
    out.push(sec('auto', 'autoLayout', t('design.autoLayout'), body, { actions: auto ? iconToggle(t, 'removeAutoLayout', 'minus', t('auto.remove')) : iconToggle(t, 'addAutoLayout', 'plus', t('auto.add')), empty: !auto }));
  }
  // Resizing inside auto layout / constraints.
  const parents = sel.map((n) => n._parent).filter(Boolean);
  const inAuto = parents.length === sel.length && parents.every((pp) => pp.layoutMode === 'horizontal' || pp.layoutMode === 'vertical');
  const sizingOptions = (axis) => [['fixed', t('sizing.fixed'), 'fixedSize'], ...(FRAME_LIKE.has(first.type) && (first.layoutMode === 'horizontal' || first.layoutMode === 'vertical') || first.type === 'TEXT' ? [['hug', t('sizing.hug'), 'hug']] : []), ...(inAuto ? [['fill', t('sizing.fill'), 'fillContainer']] : [])].map(([vv, label, ic]) => [vv, `${axis}: ${label}`, ic]);
  if (inAuto || frames.length === sel.length || sel.every((n) => n.type === 'TEXT')) {
    const sizing = `<div class="dz-grid2">${select('layoutSizingH', sizingValue(first, 'H'), sizingOptions('W'), { title: t('sizing.horizontal') })}${select('layoutSizingV', sizingValue(first, 'V'), sizingOptions('H'), { title: t('sizing.vertical') })}</div>
      <div class="dz-grid4">${field(t, 'min W', 'minWidth', first.minWidth ?? '', { title: t('sizing.minW') })}${field(t, 'max W', 'maxWidth', first.maxWidth ?? '', { title: t('sizing.maxW') })}${field(t, 'min H', 'minHeight', first.minHeight ?? '', { title: t('sizing.minH') })}${field(t, 'max H', 'maxHeight', first.maxHeight ?? '', { title: t('sizing.maxH') })}</div>
      ${inAuto ? `<div class="dz-row dz-check"><label><input type="checkbox" data-set="layoutPositioning" data-type="absolute" ${first.layoutPositioning === 'absolute' ? 'checked' : ''}/>${h(t('sizing.absolute'))}</label></div>` : ''}`;
    out.push(sec('sizing', 'fillContainer', t('design.resizing'), sizing));
  }
  if (!inAuto && parents.length === sel.length && parents.every((pp) => FRAME_LIKE.has(pp.type))) {
    out.push(sec('constraints', 'constraints', t('design.constraints'), `<div class="dz-constraints">${constraintBox(first.constraints ?? {})}<div class="dz-constraint-selects">
      ${select('constraints.h', v('constraints')?.h ?? first.constraints?.h ?? 'left', ['left', 'right', 'leftRight', 'center', 'scale'].map((x) => [x, t(`constraint.h.${x}`), { leftRight: 'distributeH', scale: 'scaleTool' }[x]]), { title: t('design.constraintH'), icon: 'constraints' })}
      ${select('constraints.v', v('constraints')?.v ?? first.constraints?.v ?? 'top', ['top', 'bottom', 'topBottom', 'center', 'scale'].map((x) => [x, t(`constraint.v.${x}`), { topBottom: 'distributeV', center: 'alignMiddle', scale: 'scaleTool' }[x]]), { title: t('design.constraintV'), icon: 'constraints' })}
      ${sel.length === 1 && first._parent && api.isScrollable(first._parent) ? `<label class="dz-check"><input type="checkbox" data-set="fixedOnScroll" data-type="bool" ${first.fixedOnScroll ? 'checked' : ''}/>${h(t('design.fixScroll'))}</label>` : ''}
    </div></div>`));
  }
  // Layer: blend, opacity, mask.
  out.push(sec('layer', 'layersPanel', t('design.layer'), `<div class="dz-grid2">${select('blendMode', v('blendMode') ?? 'normal', [['passThrough', t('blend.passThrough')], ...BLEND_MODES.map((b) => [b, t(`blend.${b}`)])], { title: t('design.blend'), icon: 'opacity' })}${field(t, '', 'opacity', Math.round((v('opacity') ?? 1) * 100), { glyph: 'opacity', type: 'percent', suffix: '%', mixed: !same('opacity'), title: t('design.opacity'), bind: { field: 'opacity', vtype: 'number', bound: bound('opacity') } })}</div>
    ${sel.length === 1 && first.isMask ? `<div class="dz-row">${icon('maskLayer', 'icon tiny')}<span>${h(t('design.isMask'))}</span>${select('maskType', first.maskType ?? 'alpha', [['alpha', t('mask.alpha')], ['vector', t('mask.vector')], ['luminance', t('mask.luminance')]])}</div>` : ''}`));
  // Group contents: change every layer inside the selected groups at once (Mixed when they differ).
  const groupKids = groupLeaves(sel);
  if (groupKids) out.push(sec('groupContents', 'groupLayer', t('group.contents', { count: groupKids.length }), groupContentsHtml(t, groupKids)));
  // Text.
  if (all((n) => n.type === 'TEXT')) out.push(sec('text', 'textLayer', t('design.text'), textHtml(api, sel, v, same), { actions: styleButton(api, 'text', first) }));
  // Fill.
  const fillKinds = sel.filter((n) => n.type !== 'SLICE' && n.type !== 'GROUP' && n.type !== 'LINE' && n.type !== 'ARROW');
  if (fillKinds.length === sel.length) {
    const fills = same('fills') ? first.fills ?? [] : null;
    const styleId = same('styleIds') ? first.styleIds?.fill : null;
    const style = styleId ? doc.styles?.[styleId] : null;
    const body = style ? `<div class="dz-style-ref">${styleSwatch(style)}<span>${h(style.name)}</span><button class="icon-button" data-act="detachStyle" data-arg="fill" title="${h(t('styles.detach'))}">${icon('swatchDetach', 'icon tiny')}</button></div>`
      : fills === null ? `<p class="dz-hint">${h(t('design.mixedFills'))}</p>` : [...fills].map((p, i) => ({ p, i })).reverse().map(({ p, i }) => paintRow(t, 'fills', p, i, doc.images)).join('');
    out.push(sec('fill', 'solidPaint', t('design.fill'), body + (sel.length === 1 && first.bound?.['fills.0'] ? `<div class="dz-bound">${icon('variableBind', 'icon tiny')}<span>${h(api.variableName(first.bound['fills.0']))}</span><button class="icon-button" data-act="unbindVariable" data-arg="fills.0">${icon('close', 'icon tiny')}</button></div>` : ''), { actions: `${styleButton(api, 'fill', first)}<button class="icon-button" data-act="bindVariable" data-field="fills.0" data-vtype="color" title="${h(t('design.bindVariable'))}">${icon('variableBind', 'icon tiny')}</button>${iconToggle(t, 'addPaint', 'plus', t('design.addFill'), { arg: 'fills' })}`, empty: fills !== null && !fills.length && !style }));
  }
  // Stroke.
  if (all((n) => n.type !== 'SLICE' && n.type !== 'GROUP')) {
    const strokes = same('strokes') ? first.strokes ?? [] : null;
    const styleId = same('styleIds') ? first.styleIds?.stroke : null;
    const style = styleId ? doc.styles?.[styleId] : null;
    const lineLike = all((n) => n.type === 'LINE' || n.type === 'ARROW' || n.type === 'VECTOR');
    const rows = style ? `<div class="dz-style-ref">${styleSwatch(style)}<span>${h(style.name)}</span><button class="icon-button" data-act="detachStyle" data-arg="stroke">${icon('swatchDetach', 'icon tiny')}</button></div>` : strokes === null ? `<p class="dz-hint">${h(t('design.mixedFills'))}</p>` : strokes.map((p, i) => paintRow(t, 'strokes', p, i, doc.images)).reverse().join('');
    const details = (strokes?.length || style) ? `<div class="dz-grid2">${field(t, '', 'strokeWeight', v('strokeWeight'), { glyph: 'lineWeight', title: t('design.strokeWeight'), min: 0, bind: { field: 'strokeWeight', vtype: 'number', bound: bound('strokeWeight') } })}${lineLike ? '' : segmented('strokeAlign', v('strokeAlign'), [['inside', 'strokeInside', t('stroke.inside')], ['center', 'strokeCenter', t('stroke.center')], ['outside', 'strokeOutside', t('stroke.outside')]])}</div>
      <div class="dz-grid2">${field(t, '', 'strokeDashes', (first.strokeDashes ?? []).join(', '), { glyph: 'dashes', type: 'list', title: t('design.dashes') })}${segmented('strokeJoin', v('strokeJoin') ?? 'miter', [['miter', 'joinMiter', t('stroke.miter')], ['round', 'joinRound', t('stroke.round')], ['bevel', 'joinBevel', t('stroke.bevel')]])}</div>
      ${lineLike ? `<div class="dz-grid2">${select('startCap', first.startCap ?? '', capOptions(t), { title: t('stroke.start') })}${select('endCap', first.endCap ?? '', capOptions(t), { title: t('stroke.end') })}</div><div class="dz-row">${segmented('strokeCap', v('strokeCap') ?? 'none', [['none', 'lineLayer', t('stroke.capNone')], ['round', 'capRound', t('stroke.capRound')], ['square', 'capSquare', t('stroke.capSquare')]])}</div>` : ''}` : '';
    out.push(sec('stroke', 'lineColor', t('design.stroke'), rows + details, { actions: `${styleButton(api, 'stroke', first)}${iconToggle(t, 'addPaint', 'plus', t('design.addStroke'), { arg: 'strokes' })}`, empty: strokes !== null && !strokes.length && !style }));
  }
  // Effects.
  {
    const effects = same('effects') ? first.effects ?? [] : null;
    const styleId = same('styleIds') ? first.styleIds?.effect : null;
    const style = styleId ? doc.styles?.[styleId] : null;
    const rows = style ? `<div class="dz-style-ref">${styleSwatch(style)}<span>${h(style.name)}</span><button class="icon-button" data-act="detachStyle" data-arg="effect">${icon('swatchDetach', 'icon tiny')}</button></div>` : effects === null ? `<p class="dz-hint">${h(t('design.mixedFills'))}</p>` : effects.map((e, i) => effectRow(t, e, i)).join('');
    out.push(sec('effects', 'effectShadow', t('design.effects'), rows, { actions: `${styleButton(api, 'effect', first)}${iconToggle(t, 'addEffect', 'plus', t('design.addEffect'))}`, empty: effects !== null && !effects.length && !style }));
  }
  // Layout grids.
  if (frames.length === sel.length && sel.length === 1) {
    const grids = first.layoutGrids ?? [];
    out.push(sec('grids', 'layoutGrid', t('design.layoutGrid'), grids.map((g, i) => gridRow(t, g, i)).join(''), { actions: `${styleButton(api, 'grid', first)}${iconToggle(t, 'addGrid', 'plus', t('design.addGrid'))}`, empty: !grids.length }));
  }
  // Selection colours (several layers or a frame with content).
  if (sel.length > 1 || first.children?.length) {
    const colors = selectionColors(sel);
    if (colors.length) out.push(sec('selColors', 'selectionColors', t('design.selectionColors'), `<div class="dz-colors">${colors.slice(0, 24).map((c) => `<button class="dz-swatch big" data-act="replaceColor" data-arg="${h(c)}" style="background:${h(c)}" title="${h(c)}"></button>`).join('')}</div>`));
  }
  // Export.
  if (sel.length === 1) {
    const ex = first.exports ?? [];
    out.push(sec('export', 'exportSettings', t('design.export'), `${ex.map((e, i) => `<div class="dz-export-row">${select(`exports.${i}.scale`, e.scale ?? 1, [[0.5, '0.5x'], [0.75, '0.75x'], [1, '1x'], [1.5, '1.5x'], [2, '2x'], [3, '3x'], [4, '4x']], { title: t('export.scale') })}<input type="text" data-set="exports.${i}.suffix" data-type="text" value="${h(e.suffix ?? '')}" placeholder="${h(t('export.suffix'))}"/>${select(`exports.${i}.format`, e.format ?? 'png', [['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WEBP'], ['svg', 'SVG'], ['pdf', 'PDF']], { title: t('export.format') })}<button class="icon-button" data-act="removeExport" data-arg="${i}">${icon('minus', 'icon tiny')}</button></div>`).join('')}
      ${ex.length ? `<button class="button small wide" data-act="exportLayers">${icon('exportImage', 'icon tiny')}<span>${h(t('export.run', { name: first.name }))}</span></button>` : ''}`, { actions: iconToggle(t, 'addExport', 'plus', t('design.addExport')), empty: !ex.length }));
  }
  return out.join('');
}

const sizingValue = (n, axis) => n[`layoutSizing${axis}`] ?? (n.type === 'TEXT' ? (axis === 'H' ? (n.textAutoResize === 'width' ? 'hug' : 'fixed') : (n.textAutoResize === 'none' || n.textAutoResize === 'truncate' ? 'fixed' : 'hug')) : 'fixed');

const capOptions = (t) => [['', t('stroke.capNone')], ['arrow', t('stroke.capArrow')], ['triangle', t('stroke.capTriangle')], ['circle', t('stroke.capCircle')], ['diamond', t('stroke.capDiamond')], ['bar', t('stroke.capBar')]];

function constraintBox(c) {
  const on = (k) => (c.h === k || c.v === k || (k === 'left' && c.h === 'leftRight') || (k === 'right' && c.h === 'leftRight') || (k === 'top' && c.v === 'topBottom') || (k === 'bottom' && c.v === 'topBottom') || (k === 'centerH' && c.h === 'center') || (k === 'centerV' && c.v === 'center') ? 'on' : '');
  return `<svg class="dz-constraint-box" viewBox="0 0 64 64" aria-hidden="true"><rect x="1" y="1" width="62" height="62" rx="4" fill="none"/><rect x="20" y="20" width="24" height="24" rx="2" fill="none"/>
    <line class="${on('top')}" data-act="constraint" data-arg="v:top" x1="32" y1="5" x2="32" y2="17"/><line class="${on('bottom')}" data-act="constraint" data-arg="v:bottom" x1="32" y1="47" x2="32" y2="59"/>
    <line class="${on('left')}" data-act="constraint" data-arg="h:left" x1="5" y1="32" x2="17" y2="32"/><line class="${on('right')}" data-act="constraint" data-arg="h:right" x1="47" y1="32" x2="59" y2="32"/>
    <line class="${on('centerH')}" data-act="constraint" data-arg="h:center" x1="26" y1="32" x2="38" y2="32"/><line class="${on('centerV')}" data-act="constraint" data-arg="v:center" x1="32" y1="26" x2="32" y2="38"/></svg>`;
}

function styleButton(api, slot, node) {
  return `<button class="icon-button" data-act="styleMenu" data-arg="${h(slot)}" title="${h(api.t('styles.pick'))}">${icon(slot === 'text' ? 'styleText' : slot === 'effect' ? 'styleEffect' : slot === 'grid' ? 'styleGrid' : 'styleColor', 'icon tiny')}</button>`;
}

function textHtml(api, sel, v, same) {
  const { t } = api;
  const first = sel[0];
  const doc = api.tab().doc;
  const styleId = same('styleIds') ? first.styleIds?.text : null;
  const style = styleId ? doc.styles?.[styleId] : null;
  const fonts = [...new Set([...(api.fonts() ?? []), ...FALLBACK_FONTS])].sort((a, b) => a.localeCompare(b));
  const family = v('fontFamily');
  const lh = first.lineHeight ?? { unit: 'auto' };
  const ls = first.letterSpacing ?? { unit: 'px', value: 0 };
  return `${style ? `<div class="dz-style-ref">${styleSwatch(style)}<span>${h(style.name)}</span><button class="icon-button" data-act="detachStyle" data-arg="text">${icon('swatchDetach', 'icon tiny')}</button></div>` : ''}
    <div class="dz-row"><input class="dz-font" type="text" list="font-list" data-set="fontFamily" data-type="text" value="${h(family ?? '')}" placeholder="${h(t('design.mixed'))}" aria-label="${h(t('text.font'))}"/><datalist id="font-list">${fonts.map((f) => `<option value="${h(f)}"></option>`).join('')}</datalist></div>
    <div class="dz-grid2">${select('fontWeight', v('fontWeight') ?? 400, FONT_WEIGHTS.map((w) => [w, `${WEIGHT_NAMES[w]} ${w}`]), { title: t('text.weight'), icon: 'bold' })}${field(t, '', 'fontSize', v('fontSize'), { glyph: 'font', mixed: !same('fontSize'), title: t('text.size'), min: 1, bind: { field: 'fontSize', vtype: 'number', bound: null } })}</div>
    <div class="dz-grid2">${field(t, '', 'lineHeight', lh.unit === 'auto' ? 'Auto' : `${num(lh.value)}${lh.unit === 'percent' ? '%' : ''}`, { glyph: 'listTool', type: 'lineHeight', title: t('text.lineHeight') })}${field(t, '', 'letterSpacing', `${num(ls.value)}${ls.unit === 'percent' ? '%' : ''}`, { glyph: 'spacing', type: 'letterSpacing', title: t('text.letterSpacing') })}</div>
    <div class="dz-grid2">${field(t, '', 'paragraphSpacing', v('paragraphSpacing') ?? 0, { glyph: 'pageBreaks', title: t('text.paragraph') })}${field(t, '', 'maxLines', first.maxLines || '', { glyph: 'textBox', title: t('text.maxLines') })}</div>
    <div class="dz-row">${segmented('textAlignH', v('textAlignH') ?? 'left', [['left', 'textAlignLeft', t('text.left')], ['center', 'textAlignCenter', t('text.center')], ['right', 'textAlignRight', t('text.right')], ['justified', 'list', t('text.justified')]])}${segmented('textAlignV', v('textAlignV') ?? 'top', [['top', 'valignTop', t('text.top')], ['middle', 'valignMiddle', t('text.middle')], ['bottom', 'valignBottom', t('text.bottom')]])}</div>
    <div class="dz-row">${segmented('textAutoResize', v('textAutoResize') ?? 'width', [['width', 'hug', t('text.autoWidth')], ['height', 'autoLayoutV', t('text.autoHeight')], ['none', 'fixedSize', t('text.fixed')], ['truncate', 'textBox', t('text.truncate')]])}</div>
    <div class="dz-row">${segmented('textDecoration', v('textDecoration') ?? 'none', [['none', 'close', t('text.noDecoration')], ['underline', 'underline', t('text.underline')], ['strikethrough', 'strike', t('text.strike')]])}${select('textCase', v('textCase') ?? 'original', ['original', 'upper', 'lower', 'title', 'smallCaps'].map((c) => [c, t(`textCase.${c}`)]), { title: t('text.case'), icon: 'textCase' })}</div>
    <div class="dz-row">${select('listStyle', v('listStyle') ?? 'none', [['none', t('list.none')], ['bullet', t('list.bullet'), 'listBullet'], ['number', t('list.number'), 'listNumber']], { title: t('text.list'), icon: 'listBullet' })}${iconToggle(t, 'toggleItalic', 'italic', t('action.italic'), { active: sel.every((n) => n.italic) })}</div>`;
}

function effectRow(t, e, i) {
  const kinds = [['dropShadow', t('effect.dropShadow')], ['innerShadow', t('effect.innerShadow')], ['layerBlur', t('effect.layerBlur')], ['backgroundBlur', t('effect.backgroundBlur')]];
  const shadow = e.type === 'dropShadow' || e.type === 'innerShadow';
  return `<div class="dz-effect">
    <div class="dz-row"><button class="dz-swatch" data-act="editEffectColor" data-arg="${i}" style="background:${h(shadow ? e.color ?? '#000000' : 'transparent')}" title="${h(t('design.color'))}" ${shadow ? '' : 'disabled'}></button>${select(`effects.${i}.type`, e.type, kinds, { title: t('design.effects') })}
      <button class="icon-button" data-act="toggleEffect" data-arg="${i}" title="${h(t(e.visible === false ? 'design.show' : 'design.hide'))}">${icon(e.visible === false ? 'eyeOff' : 'eye', 'icon tiny')}</button><button class="icon-button" data-act="removeEffect" data-arg="${i}" title="${h(t('design.remove'))}">${icon('minus', 'icon tiny')}</button></div>
    <div class="dz-grid4">${shadow ? `${field(t, 'X', `effects.${i}.x`, e.x ?? 0)}${field(t, 'Y', `effects.${i}.y`, e.y ?? 0)}` : ''}${field(t, t('effect.blur'), `effects.${i}.blur`, e.blur ?? 0, { min: 0 })}${shadow ? field(t, t('effect.spread'), `effects.${i}.spread`, e.spread ?? 0) : ''}${shadow ? field(t, '%', `effects.${i}.opacity`, Math.round((e.opacity ?? 0.25) * 100), { type: 'percent' }) : ''}</div>
  </div>`;
}

function gridRow(t, g, i) {
  const pattern = g.pattern ?? 'columns';
  return `<div class="dz-effect">
    <div class="dz-row">${select(`layoutGrids.${i}.pattern`, pattern, [['columns', t('grid.columns')], ['rows', t('grid.rows')], ['grid', t('grid.grid')]], { title: t('design.layoutGrid') })}
      <button class="icon-button" data-act="toggleGrid" data-arg="${i}">${icon(g.visible === false ? 'eyeOff' : 'eye', 'icon tiny')}</button><button class="icon-button" data-act="removeGrid" data-arg="${i}">${icon('minus', 'icon tiny')}</button></div>
    <div class="dz-grid4">${pattern === 'grid' ? field(t, t('grid.size'), `layoutGrids.${i}.size`, g.size ?? 10, { min: 1 }) : `${field(t, t('grid.count'), `layoutGrids.${i}.count`, g.count ?? 5, { min: 1 })}${field(t, t('grid.gutter'), `layoutGrids.${i}.gutter`, g.gutter ?? 20)}${field(t, t('grid.margin'), `layoutGrids.${i}.margin`, g.margin ?? 0)}${select(`layoutGrids.${i}.align`, g.align ?? 'stretch', [['stretch', t('grid.stretch')], ['start', t('grid.start')], ['center', t('grid.center')], ['end', t('grid.end')]])}`}</div>
  </div>`;
}

/** Colours used by the selection (fills and strokes, deep). */
export function selectionColors(sel) {
  const set = new Set();
  const visit = (n) => {
    for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) if (p?.type === 'solid' && p.visible !== false) set.add(toHex(p.color));
    for (const c of n.children ?? []) visit(c);
  };
  for (const n of sel) visit(n);
  return [...set];
}

function pageDesignHtml(api, sec) {
  const { t } = api;
  const tab = api.tab();
  const page = tab.page;
  const doc = tab.doc;
  const stats = statistics(doc);
  const colors = documentColors(doc, 40);
  const styleGroups = ['paint', 'text', 'effect', 'grid'].map((type) => ({ type, styles: groupedStyles(doc, type).flatMap((g) => g.styles) }));
  const collections = doc.variables?.collections ?? [];
  return [
    sec('page', 'pagesPanel', t('design.page'), `<div class="dz-row"><span class="dz-label">${h(t('design.background'))}</span><button class="dz-swatch" data-act="pageBackground" style="background:${h(page.background ?? '#F5F5F5')}" title="${h(page.background)}"></button><input class="dz-hex" type="text" data-set="page:background" data-type="color" value="${h(toHex(page.background ?? '#F5F5F5').replace('#', ''))}"/></div>
      ${collections.length ? collections.map((c) => `<div class="dz-row"><span class="dz-label">${icon('variables', 'icon tiny')}${h(c.name)}</span>${select(`pageMode:${c.id}`, page.variableModes?.[c.id] ?? c.defaultModeId, c.modes.map((m) => [m.id, m.name]), { title: t('variables.mode') })}</div>`).join('') : ''}`),
    sec('localVars', 'variables', t('design.localVariables'), `<button class="button small wide" data-act="openVariables">${icon('variables', 'icon tiny')}<span>${h(t('variables.open', { count: Object.keys(doc.variables?.vars ?? {}).length }))}</span></button>`),
    sec('localStyles', 'styleColor', t('design.localStyles'), styleGroups.map(({ type, styles }) => `<div class="dz-subtitle">${h(t(`styles.${type}`))} <span class="count">${styles.length}</span><button class="icon-button" data-act="newStyle" data-arg="${type}" title="${h(t('styles.new'))}">${icon('plus', 'icon tiny')}</button></div>${styles.map((s) => `<div class="dz-style-row" title="${h(s.description || s.name)}">${styleSwatch(s)}<span>${h(s.name)}</span><button class="icon-button" data-act="editStyle" data-arg="${h(s.id)}" title="${h(t('styles.edit'))}">${icon('edit', 'icon tiny')}</button><button class="icon-button" data-act="deleteStyle" data-arg="${h(s.id)}" title="${h(t('styles.delete'))}">${icon('trash', 'icon tiny')}</button></div>`).join('')}`).join('')),
    colors.length ? sec('docColors', 'colorSwatches', t('design.documentColors'), `<div class="dz-colors">${colors.map((c) => `<button class="dz-swatch big" data-act="replaceDocColor" data-arg="${h(c)}" style="background:${h(c)}" title="${h(t('design.docColorEdit', { color: c.toUpperCase() }))}" aria-label="${h(c)}"></button>`).join('')}</div><div class="dz-hint">${h(t('design.docColorsHint'))}</div>`) : '',
    sec('stats', 'info', t('design.statistics'), `<div class="dz-stats">${[['pages', stats.pages], ['layers', stats.layers], ['components', stats.byType.COMPONENT ?? 0], ['instances', stats.byType.INSTANCE ?? 0], ['styles', stats.styles], ['variables', stats.variables], ['images', stats.images], ['comments', stats.comments]].map(([k, val]) => `<span>${h(t(`stats.${k}`))}</span><b>${val}</b>`).join('')}</div>`),
  ].join('');
}

// ───────────────────────── right: Prototype

export function prototypeHtml(api, sel) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const page = tab.page;
  const doc = tab.doc;
  const frames = topFrames(page);
  const frameOptions = [['', t('proto.none')], ...frames.map((f) => [f.id, f.name])];
  const out = [];
  if (!sel.length) {
    out.push(section(t, 'device', 'device', t('proto.device'), `<div class="dz-row">${select('proto:device', page.prototype?.device ?? 'none', Object.entries(DEVICES).map(([id, d]) => [id, d ? `${d.name} (${d.width}×${d.height})` : t('proto.noDevice')]), { title: t('proto.device'), icon: 'device' })}</div>
      <div class="dz-row"><span class="dz-label">${h(t('proto.background'))}</span><button class="dz-swatch" data-act="protoBackground" style="background:${h(page.prototype?.background ?? '#1E1E1E')}"></button></div>`));
    out.push(section(t, 'flows', 'flowStart', t('proto.flows'), `${(page.flows ?? []).map((f) => `<div class="dz-flow">${icon('flowStart', 'icon tiny')}<input type="text" data-set="flow:${h(f.id)}:name" data-type="text" value="${h(f.name)}"/><span class="dz-value">${h(frames.find((x) => x.id === f.startId)?.name ?? '—')}</span><button class="icon-button" data-act="playFlow" data-arg="${h(f.id)}" title="${h(t('proto.play'))}">${icon('present', 'icon tiny')}</button><button class="icon-button" data-act="removeFlow" data-arg="${h(f.id)}" title="${h(t('design.remove'))}">${icon('minus', 'icon tiny')}</button></div>`).join('') || `<p class="dz-hint">${h(t('proto.noFlows'))}</p>`}`));
    out.push(`<p class="dz-hint">${icon('info', 'icon tiny')} ${h(t('proto.hint'))}</p>`);
    return out.join('');
  }
  if (sel.length > 1) return `<p class="dz-hint">${h(t('proto.oneLayer'))}</p>`;
  const n = sel[0];
  const isFrame = n._parent === null || n._parent?.type === 'SECTION';
  if (isFrame && FRAME_LIKE.has(n.type)) {
    const flow = (page.flows ?? []).find((f) => f.startId === n._ref);
    out.push(section(t, 'flowStart', 'flowStart', t('proto.flowStart'), flow ? `<div class="dz-flow">${icon('flowStart', 'icon tiny')}<span>${h(flow.name)}</span><button class="icon-button" data-act="removeFlow" data-arg="${h(flow.id)}">${icon('minus', 'icon tiny')}</button></div>` : `<button class="button small wide" data-act="addFlow">${icon('flowStart', 'icon tiny')}<span>${h(t('proto.addFlow'))}</span></button>`));
  }
  if (FRAME_LIKE.has(n.type)) {
    out.push(section(t, 'scroll', 'autoLayoutV', t('proto.scrolling'), `<div class="dz-row">${select('overflowDirection', n.overflowDirection ?? 'none', [['none', t('scroll.none')], ['horizontal', t('scroll.horizontal')], ['vertical', t('scroll.vertical')], ['both', t('scroll.both')]], { title: t('proto.overflow') })}</div>`));
  }
  out.push(section(t, 'control', 'controlKind', t('protoControl.title'), controlHtml(api, n, doc)));
  const interactions = n.interactions ?? [];
  out.push(section(t, 'interactions', 'interaction', t('proto.interactions'), interactions.map((it, i) => interactionHtml(api, it, i, frameOptions, doc)).join('') || `<p class="dz-hint">${h(t('proto.noInteractions'))}</p>`, { actions: iconToggle(t, 'addInteraction', 'plus', t('proto.add')) }));
  return out.join('');
}

const CONTROL_LABELS = { none: 'protoControl.kind.none', input: 'protoControl.kind.input', toggle: 'protoControl.kind.toggle', slider: 'protoControl.kind.slider', tabs: 'protoControl.kind.tabs', dropdown: 'protoControl.kind.dropdown' };
const CONTROL_HINTS = { none: 'protoControl.hint.none', input: 'protoControl.hint.input', toggle: 'protoControl.hint.toggle', slider: 'protoControl.hint.slider', tabs: 'protoControl.hint.tabs', dropdown: 'protoControl.hint.dropdown' };
const CONTROL_ICONS = { none: 'close', input: 'textBox', toggle: 'controlKind', slider: 'controlSlider', tabs: 'controlTabs', dropdown: 'chevronDown' };

/** "This layer works as …": the kind of control the player makes of it, and its settings. */
function controlHtml(api, n, doc) {
  const { t } = api;
  const c = n.control ?? {};
  const kind = CONTROL_KINDS.includes(c.kind) ? c.kind : 'none';
  // Only variables that can hold the control's value: text, on/off or a number.
  const fits = { input: ['string'], dropdown: ['string'], toggle: ['boolean'], slider: ['number'], tabs: ['number', 'string'] }[kind] ?? [];
  const vars = Object.values(doc.variables?.vars ?? {}).filter((v) => fits.includes(v.type) || v.id === c.variableId);
  let screen = n;
  while (screen._parent && screen._parent.type !== 'SECTION') screen = screen._parent;
  const rows = [`<div class="dz-row">${select('control.kind', kind, CONTROL_KINDS.map((k) => [k, t(CONTROL_LABELS[k]), CONTROL_ICONS[k]]), { title: t('protoControl.kind'), icon: 'controlKind' })}</div>`];
  if (kind !== 'none') rows.push(`<div class="dz-row">${select('control.variableId', c.variableId ?? '', [['', t('protoControl.noVariable')], ...vars.map((v) => [v.id, v.name, 'variableBind'])], { title: t('protoControl.variable'), icon: 'variableBind' })}</div>`);
  if (kind === 'input') {
    rows.push(`<div class="dz-row">${field(t, t('protoControl.placeholder'), 'control.placeholder', c.placeholder ?? '', { type: 'text' })}</div>`);
    rows.push(`<div class="dz-row dz-check"><label><input type="checkbox" data-set="control.password" data-type="bool" ${c.password ? 'checked' : ''}/>${h(t('protoControl.password'))}</label></div>`);
  }
  if (kind === 'slider') rows.push(`<div class="dz-grid3">${field(t, t('protoControl.min'), 'control.min', c.min ?? 0)}${field(t, t('protoControl.max'), 'control.max', c.max ?? 100)}${field(t, t('protoControl.step'), 'control.step', c.step ?? 1, { min: 0 })}</div>`);
  if (kind === 'tabs') rows.push(`<div class="dz-row">${select('control.panelsId', c.panelsId ?? '', [['', t('protoControl.noPanels')], ...panelCandidates(doc, screen._ref ?? screen.id, n.id).map((x) => [x.id, x.name, 'frameLayer'])], { title: t('protoControl.panels'), icon: 'frameLayer' })}</div>`);
  if (kind === 'dropdown') rows.push(`<div class="dz-row">${field(t, t('protoControl.options'), 'control.options', c.options ?? '', { type: 'text', title: t('protoControl.optionsHint') })}</div>`);
  rows.push(`<p class="dz-hint">${icon('info', 'icon tiny')} ${h(t(CONTROL_HINTS[kind]))}</p>`);
  return rows.join('');
}

function interactionHtml(api, it, i, frameOptions, doc) {
  const { t } = api;
  const a = it.actions?.[0] ?? { type: 'navigate' };
  const tr = a.transition ?? {};
  const needsDest = ['navigate', 'openOverlay', 'swapOverlay', 'scrollTo', 'changeTo'].includes(a.type);
  const vars = Object.values(doc.variables?.vars ?? {});
  return `<div class="dz-interaction">
    <div class="dz-row">${select(`interactions.${i}.trigger.type`, it.trigger?.type ?? 'click', TRIGGERS.map((x) => [x, t(`trigger.${x}`)]), { title: t('proto.trigger') })}<button class="icon-button" data-act="removeInteraction" data-arg="${i}" title="${h(t('design.remove'))}">${icon('minus', 'icon tiny')}</button></div>
    ${it.trigger?.type === 'afterDelay' ? `<div class="dz-row">${field(t, 'ms', `interactions.${i}.trigger.delay`, it.trigger.delay ?? 800, { title: t('proto.delay') })}</div>` : ''}
    ${it.trigger?.type === 'keyDown' ? `<div class="dz-row">${field(t, t('proto.key'), `interactions.${i}.trigger.key`, it.trigger.key ?? '', { type: 'text' })}</div>` : ''}
    <div class="dz-row">${select(`interactions.${i}.actions.0.type`, a.type, ACTIONS.map((x) => [x, t(`action.proto.${x}`)]), { title: t('proto.action') })}</div>
    ${needsDest && a.type !== 'changeTo' ? `<div class="dz-row">${select(`interactions.${i}.actions.0.destinationId`, a.destinationId ?? '', frameOptions, { title: t('proto.destination') })}</div>` : ''}
    ${a.type === 'changeTo' ? `<div class="dz-row">${select(`interactions.${i}.actions.0.destinationId`, a.destinationId ?? '', [['', t('proto.none')], ...api.variantsFor(api.selection()[0]).map((v) => [v.id, v.name])], { title: t('proto.variant') })}</div>` : ''}
    ${a.type === 'openUrl' ? `<div class="dz-row"><input type="text" data-set="interactions.${i}.actions.0.url" data-type="text" value="${h(a.url ?? '')}" placeholder="https://"/></div>` : ''}
    ${a.type === 'setVariable' ? `<div class="dz-row">${select(`interactions.${i}.actions.0.variableId`, a.variableId ?? '', [['', t('proto.none')], ...vars.map((vv) => [vv.id, vv.name])], { title: t('proto.variable') })}</div><div class="dz-row"><input type="text" data-set="interactions.${i}.actions.0.value" data-type="text" value="${h(a.value ?? '')}" placeholder="${h(t('proto.expression'))}"/></div>` : ''}
    ${a.type === 'conditional' ? `<div class="dz-row"><input type="text" data-set="interactions.${i}.actions.0.condition" data-type="text" value="${h(typeof a.condition === 'string' ? a.condition : '')}" placeholder="${h(t('proto.condition'))}"/></div><div class="dz-row">${select(`interactions.${i}.actions.0.then.0.destinationId`, a.then?.[0]?.destinationId ?? '', frameOptions, { title: t('proto.thenGo'), icon: 'check' })}</div><div class="dz-row">${select(`interactions.${i}.actions.0.else.0.destinationId`, a.else?.[0]?.destinationId ?? '', frameOptions, { title: t('proto.elseGo'), icon: 'close' })}</div><p class="dz-hint">${h(t('proto.conditionHint'))}</p>` : ''}
    ${a.type === 'openOverlay' || a.type === 'swapOverlay' ? `<div class="dz-row">${select(`interactions.${i}.actions.0.overlay.position`, a.overlay?.position ?? 'center', OVERLAY_POSITIONS.map((p) => [p, t(`overlay.${p}`)]), { title: t('proto.overlayPosition') })}</div><div class="dz-row dz-check"><label><input type="checkbox" data-set="interactions.${i}.actions.0.overlay.closeOnOutside" data-type="bool" ${a.overlay?.closeOnOutside !== false ? 'checked' : ''}/>${h(t('proto.closeOutside'))}</label></div>` : ''}
    ${['navigate', 'openOverlay', 'swapOverlay', 'back', 'changeTo', 'scrollTo', 'closeOverlay'].includes(a.type) ? `<div class="dz-row">${select(`interactions.${i}.actions.0.transition.type`, tr.type ?? 'instant', TRANSITIONS.map((x) => [x, t(`transition.${x}`)]), { title: t('proto.animation') })}</div>
      ${tr.type && tr.type !== 'instant' ? `<div class="dz-grid2">${['moveIn', 'moveOut', 'push', 'slideIn', 'slideOut'].includes(tr.type) ? select(`interactions.${i}.actions.0.transition.direction`, tr.direction ?? 'left', DIRECTIONS.map((d) => [d, t(`direction.${d}`)]), { title: t('proto.direction') }) : ''}${select(`interactions.${i}.actions.0.transition.easing`, tr.easing ?? 'easeOut', EASINGS.map((x) => [x, t(`easing.${x}`)]), { title: t('proto.easing') })}${field(t, 'ms', `interactions.${i}.actions.0.transition.duration`, tr.duration ?? 300, { min: 0, title: t('proto.duration') })}</div>` : ''}` : ''}
  </div>`;
}

// ───────────────────────── right: Inspect

export function inspectHtml(api, sel) {
  const { t } = api;
  if (!sel.length) return `<div class="dz-inspect"><p class="dz-hint">${icon('info', 'icon tiny')} ${h(t('inspect.select'))}</p></div>`;
  const n = sel[0];
  const lang = api.settings().codeLanguage ?? 'css';
  const code = codeFor(n, lang);
  const props = cssProperties(n, { absolute: true });
  const fills = visiblePaints(n.fills);
  const textColor = n.type === 'TEXT' && fills[0]?.type === 'solid' ? fills[0].color : null;
  const bgColor = n._parent ? visiblePaints(n._parent.fills).find((p) => p.type === 'solid')?.color : null;
  return `<div class="dz-inspect">
    <div class="dz-head">${icon(layerIcon(n), 'icon')}<span class="dz-title">${h(n.name)}</span></div>
    <div class="dz-stats">${[['W', n.width], ['H', n.height], ['X', n._box.x], ['Y', n._box.y]].map(([k, val]) => `<span>${k}</span><b>${num(val)}</b>`).join('')}</div>
    ${textColor && bgColor ? `<div class="dz-row">${icon('contrast', 'icon tiny')}<span>${h(t('inspect.contrast', { ratio: contrastRatio(textColor, bgColor).toFixed(2) }))}</span><span class="badge ${contrastRatio(textColor, bgColor) >= 4.5 ? 'ok' : 'warn'}">${contrastRatio(textColor, bgColor) >= 7 ? 'AAA' : contrastRatio(textColor, bgColor) >= 4.5 ? 'AA' : 'Fail'}</span></div>` : ''}
    <div class="dz-row dz-code-row"><div class="dz-code-tabs" role="tablist">${CODE_LANGUAGES.map((l) => `<button class="dz-tab ${lang === l ? 'active' : ''}" data-act="codeLanguage" data-arg="${l}" role="tab" aria-selected="${lang === l}" title="${h(t(`code.${l}`))}"><span>${h(t(`code.${l}`))}</span></button>`).join('')}</div><button class="icon-button" data-act="copyCode" title="${h(t('inspect.copy'))}">${icon('copy', 'icon tiny')}</button></div>
    <pre class="dz-code"><code>${h(code)}</code></pre>
    <div class="dz-subtitle">${h(t('inspect.properties'))}</div>
    <div class="dz-props">${props.map(([k, val]) => `<span>${h(k)}</span><code>${h(val)}</code>`).join('')}</div>
    ${n.type === 'TEXT' ? `<div class="dz-subtitle">${h(t('inspect.content'))}</div><pre class="dz-code small">${h(n.characters)}</pre>` : ''}
    <div class="dz-buttons"><button class="button small" data-act="copyHtml">${icon('htmlFile', 'icon tiny')}<span>${h(t('inspect.copyHtml'))}</span></button><button class="button small" data-act="copySvg">${icon('copySvg', 'icon tiny')}<span>${h(t('inspect.copySvg'))}</span></button></div>
  </div>`;
}

// ───────────────────────── right: Comments

export function commentsHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const showResolved = api.settings().showResolvedComments;
  const list = (tab.doc.comments ?? []).filter((c) => showResolved || !c.resolved).sort((a, b) => b.created.localeCompare(a.created));
  const active = api.activeComment();
  const when = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return iso; } };
  return `<div class="dz-subhead"><span class="dz-section-title">${icon('commentsPanel', 'icon tiny')}<span>${h(t('panel.comments'))}</span><span class="count">${list.length}</span></span>
      <label class="dz-check"><input type="checkbox" data-set="setting:showResolvedComments" data-type="bool" ${showResolved ? 'checked' : ''}/>${h(t('comments.showResolved'))}</label></div>
    <div class="dz-comments">${list.map((c) => `<article class="dz-comment ${c.resolved ? 'resolved' : ''} ${active === c.id ? 'active' : ''}" data-comment-id="${h(c.id)}">
      <header><span class="dz-avatar">${h((c.author || '?').charAt(0).toUpperCase())}</span><b>${h(c.author || t('comments.anonymous'))}</b><small>${h(when(c.created))}</small>
        <button class="icon-button" data-act="gotoComment" data-arg="${h(c.id)}" title="${h(t('comments.goto'))}">${icon('zoomSelection', 'icon tiny')}</button>
        <button class="icon-button" data-act="resolveComment" data-arg="${h(c.id)}" title="${h(t(c.resolved ? 'comments.reopen' : 'comments.resolve'))}">${icon(c.resolved ? 'refresh' : 'check', 'icon tiny')}</button>
        <button class="icon-button" data-act="deleteComment" data-arg="${h(c.id)}" title="${h(t('comments.delete'))}">${icon('trash', 'icon tiny')}</button></header>
      <p>${h(c.text)}</p>
      ${c.replies.map((r) => `<div class="dz-reply"><b>${h(r.author || t('comments.anonymous'))}</b> <small>${h(when(r.created))}</small><p>${h(r.text)}</p></div>`).join('')}
      <div class="dz-reactions">${Object.entries(c.reactions ?? {}).map(([e, who]) => `<button class="dz-reaction" data-act="react" data-arg="${h(c.id)}" data-emoji="${h(e)}">${h(e)} ${who.length}</button>`).join('')}${['👍', '❤️', '🎉', '👀'].map((e) => `<button class="dz-reaction add" data-act="react" data-arg="${h(c.id)}" data-emoji="${h(e)}" title="${h(e)}">${h(e)}</button>`).join('')}</div>
      <div class="dz-reply-box"><input type="text" data-reply="${h(c.id)}" placeholder="${h(t('comments.reply'))}"/><button class="icon-button" data-act="sendReply" data-arg="${h(c.id)}" title="${h(t('comments.send'))}">${icon('send', 'icon tiny')}</button></div>
    </article>`).join('') || `<p class="dz-hint">${icon('info', 'icon tiny')} ${h(t('comments.empty'))}</p>`}</div>`;
}

// ───────────────────────── right: Version history

export function historyHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const versions = tab.doc.versions ?? [];
  const when = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return iso; } };
  const undo = tab.history.undoStack.slice(-12).reverse();
  return `<div class="dz-subhead"><span class="dz-section-title">${icon('versionHistory', 'icon tiny')}<span>${h(t('panel.history'))}</span></span><button class="button small" data-act="saveVersion">${icon('plus', 'icon tiny')}<span>${h(t('history.save'))}</span></button></div>
    <div class="dz-versions">${versions.map((v) => `<div class="dz-version" data-version="${h(v.id)}"><div><b>${h(v.name || t('history.autosave'))}</b><small>${h(when(v.created))}${v.author ? ` · ${h(v.author)}` : ''}</small>${v.description ? `<p>${h(v.description)}</p>` : ''}</div>
      <span class="dz-version-tools"><button class="icon-button" data-act="restoreVersion" data-arg="${h(v.id)}" title="${h(t('history.restore'))}">${icon('restart', 'icon tiny')}</button><button class="icon-button" data-act="duplicateVersion" data-arg="${h(v.id)}" title="${h(t('history.duplicate'))}">${icon('duplicate', 'icon tiny')}</button><button class="icon-button" data-act="deleteVersion" data-arg="${h(v.id)}" title="${h(t('history.delete'))}">${icon('trash', 'icon tiny')}</button></span></div>`).join('') || `<p class="dz-hint">${h(t('history.empty'))}</p>`}</div>
    <div class="dz-subtitle">${h(t('history.recent'))}</div>
    <div class="dz-undo-list">${undo.map((e) => `<div class="dz-undo">${icon('undo', 'icon tiny')}<span>${h(e.label)}</span></div>`).join('') || `<p class="dz-hint">${h(t('history.noUndo'))}</p>`}</div>`;
}

// ───────────────────────── bottom: variables

export function variablesHtml(api) {
  const { t } = api;
  const tab = api.tab();
  if (!tab) return '';
  const doc = tab.doc;
  const cols = doc.variables?.collections ?? [];
  const current = api.variableCollection() ?? cols[0]?.id ?? null;
  const col = current ? collectionById(doc, current) : null;
  const vars = col ? variablesIn(doc, col.id) : [];
  const typeIcon = { color: 'styleColor', number: 'percent', string: 'textLayer', boolean: 'check' };
  const cell = (v, m) => {
    const raw = v.values[m.id];
    if (raw && typeof raw === 'object' && raw.alias) return `<span class="dz-alias" title="${h(t('variables.alias'))}">${icon('variableBind', 'icon tiny')}${h(doc.variables.vars[raw.alias]?.name ?? '?')}<button class="icon-button" data-act="unaliasVariable" data-arg="${h(v.id)}" data-mode="${h(m.id)}">${icon('close', 'icon tiny')}</button></span>`;
    const value = resolveVariable(doc, v.id, { [col.id]: m.id });
    if (v.type === 'color') return `<span class="dz-var-color"><button class="dz-swatch" data-act="editVariableColor" data-arg="${h(v.id)}" data-mode="${h(m.id)}" style="background:${h(value)}"></button><input type="text" data-set="var:${h(v.id)}:${h(m.id)}" data-type="color" value="${h(toHex(value ?? '#000').replace('#', ''))}"/></span>`;
    if (v.type === 'boolean') return `<label class="dz-switch"><input type="checkbox" data-set="var:${h(v.id)}:${h(m.id)}" data-type="bool" ${value ? 'checked' : ''}/><span></span></label>`;
    return `<input type="text" data-set="var:${h(v.id)}:${h(m.id)}" data-type="${v.type === 'number' ? 'num' : 'text'}" value="${h(value ?? '')}"/>`;
  };
  return `<div class="dz-vars">
    <aside class="dz-var-cols"><div class="dz-subtitle">${h(t('variables.collections'))}<button class="icon-button" data-act="addCollection" title="${h(t('variables.addCollection'))}">${icon('plus', 'icon tiny')}</button></div>
      ${cols.map((c) => `<div class="dz-var-col ${c.id === current ? 'active' : ''}" data-act="pickCollection" data-arg="${h(c.id)}"><span>${h(c.name)}</span><span class="count">${variablesIn(doc, c.id).length}</span></div>`).join('') || `<p class="dz-hint">${h(t('variables.noCollections'))}</p>`}
      <button class="button small wide" data-act="exportTokens">${icon('tokens', 'icon tiny')}<span>${h(t('variables.exportTokens'))}</span></button></aside>
    <section class="dz-var-table">${col ? `<div class="dz-var-head">${icon('variables', 'icon tiny')}<input type="text" data-set="collection:${h(col.id)}:name" data-type="text" value="${h(col.name)}" title="${h(t('variables.collections'))}"/></div>
      <div class="dz-var-modes">${col.modes.map((m) => `<span class="dz-mode-head"><input type="text" data-set="mode:${h(col.id)}:${h(m.id)}" data-type="text" value="${h(m.name)}" title="${h(t('variables.mode'))}"/>${col.modes.length > 1 ? `<button class="icon-button" data-act="removeMode" data-arg="${h(m.id)}" title="${h(t('variables.removeMode'))}">${icon('minus', 'icon tiny')}</button>` : ''}</span>`).join('')}<button class="icon-button" data-act="addMode" title="${h(t('variables.addMode'))}">${icon('plus', 'icon tiny')}</button></div>
      <div class="dz-var-items">${vars.map((v) => `<div class="dz-var-item"><div class="dz-var-name">${icon(typeIcon[v.type], 'icon tiny')}<input type="text" data-set="varName:${h(v.id)}" data-type="text" value="${h(v.name)}"/><button class="icon-button" data-act="aliasVariable" data-arg="${h(v.id)}" title="${h(t('variables.alias'))}">${icon('variableBind', 'icon tiny')}</button><button class="icon-button" data-act="deleteVariable" data-arg="${h(v.id)}" title="${h(t('design.remove'))}">${icon('trash', 'icon tiny')}</button></div>
        ${col.modes.map((m) => `<div class="dz-var-value">${col.modes.length > 1 ? `<span class="dz-var-mode" title="${h(m.name)}">${h(m.name)}</span>` : ''}${cell(v, m)}</div>`).join('')}</div>`).join('')}</div>
      <div class="dz-buttons">${['color', 'number', 'string', 'boolean'].map((type) => `<button class="button small" data-act="addVariable" data-arg="${type}">${icon(typeIcon[type], 'icon tiny')}<span>${h(t(`variables.type.${type}`))}</span></button>`).join('')}</div>` : `<p class="dz-hint">${h(t('variables.createFirst'))}</p>`}</section>
  </div>`;
}

export { childrenOf };
