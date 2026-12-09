// What the side panels' controls do: data-set="<field path>" (a value typed or picked) and
// data-act="<action>" (a button). Values go to the selected layers (overrides for layers inside
// instances), the page, the document's styles, variables, comments and versions. The paint picker,
// style and variable pickers open as popup windows.
import { activeTab, anchorBelow, app, ask, change, measure, notify, popups, prompt, resolvedOf, selNodes, selRefs, showError, state, t } from '../core.js';
import { clone, components, findNode, FRAME_LIKE, solid, imagePaint, newId } from '../design/model.js';
import { getPath, setPath } from '../design/edit.js';
import { splitRef, setOverride } from '../design/resolve.js';
import { resizeNode, addAutoLayout } from '../design/layout.js';
import { documentColors, normalizeHex, paintCss, toHex } from '../design/paint.js';
import { createStyle, styleFromNode, setNodeStyle, detachStyle, deleteStyle, groupedStyles, SLOT_TYPES } from '../design/styles.js';
import { addMode, createCollection, createVariable, deleteVariable, removeMode, resolveVariable, variablesIn } from '../design/variables.js';
import { addFlow, createInteraction } from '../design/prototype.js';
import { FOLDED_BY_DEFAULT } from './insertpanel.js';
import { groupLeaves } from './panels.js';
import { ASSET_GROUPS } from '../domain/assets.js';
import { layerColors, PALETTE_PREFIX, removePalette, savePalette } from '../domain/palettes.js';
import { addProperty, removeProperty, bindProperty, propertyOwner, setVariant, swapInstance, addVariant, pushOverridesToMain } from '../design/components.js';
import { codeFor, htmlFor } from '../design/inspect.js';
import { layerSvg } from '../design/render.js';
import { saveVersion, restoreVersion, versionDocument, resolveComment, deleteComment, reactComment, replyComment, restoreSnapshot } from '../design/format.js';
import * as ops from './ops.js';
import * as native from '../platform/native.js';

const doc = () => activeTab()?.doc;
const num = (v) => Number(String(v).replace(',', '.').replace(/[^\d.+-]/g, ''));
const TOP_LEVEL = (path) => path.split('.')[0];

// ───────────────────────── values from inputs

/** The value an input holds, by its data-type; undefined when unreadable. */
export function readValue(input) {
  const type = input.dataset.type ?? 'text';
  const raw = input.dataset.setValue ?? (input.type === 'checkbox' ? input.checked : input.value);
  switch (type) {
    case 'num': {
      if (String(raw).trim() === '') return null;
      const v = evalNumber(String(raw));
      if (!Number.isFinite(v)) return undefined;
      const min = input.dataset.min !== undefined ? Number(input.dataset.min) : -Infinity;
      const max = input.dataset.max !== undefined ? Number(input.dataset.max) : Infinity;
      return Math.min(max, Math.max(min, v));
    }
    case 'percent': { const v = evalNumber(String(raw)); return Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : undefined; }
    case 'color': return normalizeHex(raw) ?? undefined;
    case 'bool': return Boolean(raw === true || raw === 'true' || (input.type === 'checkbox' && input.checked));
    case 'absolute': return input.checked ? 'absolute' : 'auto';
    case 'list': return String(raw).split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
    case 'lineHeight': {
      const s = String(raw).trim().toLowerCase();
      if (!s || s === 'auto') return { unit: 'auto', value: 0 };
      const v = num(s);
      if (!Number.isFinite(v)) return undefined;
      return s.endsWith('%') ? { unit: 'percent', value: v } : { unit: 'px', value: v };
    }
    case 'letterSpacing': {
      const s = String(raw).trim();
      const v = num(s);
      if (!Number.isFinite(v)) return undefined;
      return s.endsWith('%') ? { unit: 'percent', value: v } : { unit: 'px', value: v };
    }
    default: return String(raw);
  }
}

/** Arithmetic typed into number fields ("120+16", "50*2"). */
export function evalNumber(text) {
  const s = text.replace(',', '.').replace(/[^\d.+\-*/() ]/g, '');
  if (!s.trim()) return NaN;
  if (!/^[\d.+\-*/() ]+$/.test(s)) return NaN;
  try {
    // Only digits, dots, spaces, parentheses and + - * / reach this point.
    const v = Function(`"use strict"; return (${s});`)();
    return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : NaN;
  } catch { return NaN; }
}

// ───────────────────────── writing to the selection

/** Sets a field path on every selected layer (stored layers directly, insides of instances as overrides). */
/** One field of every layer inside the selected groups (right panel › Group contents). */
function setOnGroupContents(key, value) {
  const kids = groupLeaves(selNodes());
  if (!kids?.length || value === null) return;
  const isText = (n) => n.type === 'TEXT';
  const isShape = (n) => !isText(n) && n.type !== 'LINE' && n.type !== 'ARROW';
  const plan = {
    fill: [isShape, () => ({ fills: [solid(value)] })],
    stroke: [() => true, (n) => ({ strokes: [solid(value)], strokeWeight: n.strokes?.length ? n.strokeWeight : 1 })],
    strokeWeight: [(n) => (n.strokes ?? []).length > 0, () => ({ strokeWeight: value })],
    textColor: [isText, () => ({ fills: [solid(value)] })],
    fontSize: [isText, () => ({ fontSize: value })],
    fontFamily: [isText, () => ({ fontFamily: String(value) })],
    cornerRadius: [(n) => isShape(n) && 'cornerRadius' in n, () => ({ cornerRadius: value })],
  }[key];
  if (!plan) return;
  const [which, patchOf] = plan;
  // A style the layer uses would hide the new value: the slot is detached.
  const slot = { fill: 'fill', textColor: 'fill', stroke: 'stroke', strokeWeight: null, fontSize: 'text', fontFamily: 'text', cornerRadius: null }[key];
  change('op.groupContents', (d) => {
    for (const n of kids.filter(which)) {
      const patch = patchOf(n);
      if (slot && n.styleIds?.[slot]) { const ids = { ...n.styleIds }; delete ids[slot]; patch.styleIds = ids; }
      // So would a variable bound to the field (fills.0 → colour variable).
      const fields = Object.keys(patch);
      const boundKeys = Object.keys(n.bound ?? {}).filter((k) => fields.some((f) => k === f || k.startsWith(`${f}.`)));
      if (boundKeys.length) { const b = { ...n.bound }; for (const k of boundKeys) delete b[k]; patch.bound = b; }
      if (splitRef(n._ref).inInstance) { setOverride(d, n._ref, patch); continue; }
      const node = findNode(d, n._ref);
      if (node) Object.assign(node, patch);
    }
  });
}

export function setOnSelection(path, value, { label = 'op.property', live = false } = {}) {
  const refs = selRefs();
  if (!refs.length) return;
  const apply = (d) => {
    for (const ref of refs) {
      const { inInstance } = splitRef(ref);
      if (inInstance) {
        const shown = resolvedOf(ref);
        if (!shown) continue;
        const top = TOP_LEVEL(path);
        const copy = { [top]: clone(shown[top]) };
        setPath(copy, path, value);
        setOverride(d, ref, { [top]: copy[top] });
        continue;
      }
      const node = findNode(d, ref);
      if (!node) continue;
      writeField(node, path, value);
    }
  };
  if (live) { const tab = activeTab(); apply(tab.doc); tab.settle(); tab.touch(); state.view?.render(); return; }
  change(label, (d) => apply(d));
}

/** One field of a stored layer, with the side effects the field has. */
function writeField(node, path, value) {
  if (path === 'width' || path === 'height') {
    if (value === null) return;
    const w = path === 'width' ? value : node.width;
    let h = path === 'height' ? value : node.height;
    let w2 = w;
    if (node.constrainProportions && node.width && node.height) {
      if (path === 'width') h = (value / node.width) * node.height; else w2 = (value / node.height) * node.width;
    }
    resizeNode(node, Math.max(0.01, w2), Math.max(node.type === 'LINE' ? 0 : 0.01, h), { measure });
    if (node.type === 'TEXT' && path === 'width' && node.textAutoResize === 'width') node.textAutoResize = 'height';
    if (node.type === 'TEXT' && path === 'height') node.textAutoResize = 'none';
    if (node.layoutSizingH === 'hug' && path === 'width') node.layoutSizingH = 'fixed';
    if (node.layoutSizingV === 'hug' && path === 'height') node.layoutSizingV = 'fixed';
    return;
  }
  if (path === 'layoutSizingH' || path === 'layoutSizingV') {
    node[path] = value;
    if (node.type === 'TEXT') {
      const h = path === 'layoutSizingH' ? value : node.layoutSizingH ?? (node.textAutoResize === 'width' ? 'hug' : 'fixed');
      const v = path === 'layoutSizingV' ? value : node.layoutSizingV ?? (node.textAutoResize === 'none' ? 'fixed' : 'hug');
      node.textAutoResize = h === 'hug' ? 'width' : v === 'hug' ? 'height' : 'none';
    }
    return;
  }
  if (path === 'textAutoResize') { node.textAutoResize = value; delete node.layoutSizingH; delete node.layoutSizingV; return; }
  if (path === 'primaryAxisAlign' && value === 'packed') { if (node.primaryAxisAlign === 'spaceBetween') node.primaryAxisAlign = 'min'; return; }
  if (path === 'blendMode' && value === 'passThrough') { node.blendMode = 'normal'; return; }
  if (path === 'cornerRadius') { node.cornerRadius = value ?? 0; delete node.cornerRadii; return; }
  if (path === 'maxLines' || path === 'minWidth' || path === 'maxWidth' || path === 'minHeight' || path === 'maxHeight') { if (value === null || value === 0) delete node[path]; else node[path] = value; return; }
  if (/^effects\.\d+\.type$/.test(path)) {
    const e = getPath(node, path.replace(/\.type$/, ''));
    if (e) { e.type = value; if ((value === 'dropShadow' || value === 'innerShadow') && e.color === undefined) Object.assign(e, { color: '#000000', opacity: 0.25, x: 0, y: 4, spread: 0 }); }
    return;
  }
  if (/^interactions\.\d+\.actions\.0\.type$/.test(path)) {
    const a = getPath(node, path.replace(/\.type$/, ''));
    if (a) { a.type = value; if (value === 'openOverlay' || value === 'swapOverlay') a.overlay = a.overlay ?? { position: 'center', closeOnOutside: true }; }
    return;
  }
  if (/^interactions\.\d+\.trigger\.type$/.test(path)) {
    const tr = getPath(node, path.replace(/\.type$/, ''));
    if (tr) { tr.type = value; if (value === 'afterDelay' && !tr.delay) tr.delay = 800; }
    return;
  }
  if (/^(fills|strokes)\.\d+\.color$/.test(path)) {
    const p = getPath(node, path.replace(/\.color$/, ''));
    if (p) { p.type = 'solid'; p.color = value; }
    return;
  }
  setPath(node, path, value);
  if (/^(fills|strokes)/.test(path) && node.styleIds) {
    const slot = path.startsWith('fills') ? 'fill' : 'stroke';
    if (node.styleIds[slot]) delete node.styleIds[slot];
  }
}

// ───────────────────────── data-set

/** A control with data-set changed (change / Enter / a segment button). */
export function setFromControl(input, { live = false } = {}) {
  const path = input.dataset.set;
  if (!path) return;
  const value = readValue(input);
  if (value === undefined) { app.renderRight?.(); return; }
  const tab = activeTab();
  if (!tab) return;
  // Settings, page and document fields.
  if (path.startsWith('setting:')) { app.updateSettings({ [path.slice(8)]: value }); return; }
  if (path === 'page:background') { change('op.pageBackground', (d, page) => { page.background = value; }); return; }
  if (path.startsWith('pageMode:')) { const col = path.slice(9); change('op.mode', (d, page) => { page.variableModes = { ...(page.variableModes ?? {}), [col]: value }; }); return; }
  if (path === 'proto:device') { change('op.device', (d, page) => { page.prototype = { ...(page.prototype ?? {}), device: value }; }); return; }
  if (path.startsWith('flow:')) { const [, id, key] = path.split(':'); change('op.flow', (d, page) => { const f = (page.flows ?? []).find((x) => x.id === id); if (f) f[key] = value; }); return; }
  if (path.startsWith('var:')) {
    const [, vid, mid] = path.split(':');
    change('op.variable', (d) => { const v = d.variables.vars[vid]; if (v) v.values[mid] = value; });
    return;
  }
  if (path.startsWith('varName:')) { const id = path.slice(8); change('op.variable', (d) => { const v = d.variables.vars[id]; if (v && value) v.name = value; }); return; }
  if (path.startsWith('collection:')) { const [, id] = path.split(':'); change('op.variable', (d) => { const c = d.variables.collections.find((x) => x.id === id); if (c && value) c.name = value; }); return; }
  if (path.startsWith('mode:')) { const [, col, mid] = path.split(':'); change('op.variable', (d) => { const m = d.variables.collections.find((x) => x.id === col)?.modes.find((x) => x.id === mid); if (m && value) m.name = value; }); return; }
  if (path === 'preset') {
    const [w, h] = String(value).split('x').map(Number);
    if (w && h) change('op.resize', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n) resizeNode(n, w, h, { measure }); } });
    return;
  }
  if (path.startsWith('variant:')) {
    const property = path.slice(8);
    const ref = selRefs()[0];
    change('op.variant', (d) => {
      const { id, inInstance } = splitRef(ref);
      if (inInstance) {
        const shown = resolvedOf(ref);
        const target = shown ? { ...shown, mainId: shown._main ?? shown.mainId, propValues: shown.propValues ?? {} } : null;
        if (target) { setVariant(d, target, property, value); setOverride(d, ref, { mainId: target.mainId }); }
      } else {
        const inst = findNode(d, id);
        if (inst) setVariant(d, inst, property, value);
      }
    });
    return;
  }
  if (path.startsWith('prop:')) {
    const propId = path.slice(5);
    const ref = selRefs()[0];
    change('op.property', (d) => {
      if (splitRef(ref).inInstance) {
        const shown = resolvedOf(ref);
        setOverride(d, ref, { propValues: { ...(shown?.propValues ?? {}), [propId]: value } });
      } else {
        const inst = findNode(d, ref);
        if (inst) inst.propValues = { ...(inst.propValues ?? {}), [propId]: value };
      }
    });
    return;
  }
  if (path.startsWith('propRef:')) {
    const field = path.slice(8);
    change('op.property', (d) => { const n = findNode(d, selRefs()[0]); if (n) bindProperty(n, field, value || null); });
    return;
  }
  if (path === 'description' && selRefs().length === 1 && ['COMPONENT', 'COMPONENT_SET'].includes(resolvedOf(selRefs()[0])?.type)) {
    change('op.property', (d) => { const n = findNode(d, selRefs()[0]); if (n) n.description = value; });
    return;
  }
  if (path.startsWith('children:')) { setOnGroupContents(path.slice(9), value); return; }
  if (path === 'name') { if (String(value).trim()) setOnSelection('name', String(value).trim(), { label: 'op.rename' }); else app.renderRight?.(); return; }
  setOnSelection(path, value, { live });
}

// ───────────────────────── the user's palettes

/** Opens the palette window for a new palette (id null: the selection's colours to start from) or one of the user's own. */
async function editPalette(id) {
  const list = state.settings.customPalettes ?? [];
  const palette = id ? list.find((p) => p.id === id) ?? null : null;
  if (id && !palette) return;
  const result = await popups.open('palette', { palette, selection: layerColors(selNodes()) });
  if (!result) return;
  const next = result.remove ? removePalette(list, result.remove) : result.palette ? savePalette(list, result.palette) : null;
  if (!next) return;
  app.updateSettings({ customPalettes: next }, { quiet: true });
  if (!state.settings.insertOpen?.includes('myPalettes')) app.updateSettings({ insertOpen: [...(state.settings.insertOpen ?? []), 'myPalettes'], insertFolded: (state.settings.insertFolded ?? []).filter((g) => g !== 'myPalettes') }, { quiet: true });
  app.renderLeft();
}

// ───────────────────────── paints (picker popup)

/** Opens the paint picker for a fill / stroke / effect colour / page background / variable; resolves to the result. */
export async function pickPaint(paint, { title = t('paint.title'), anchor = null, types, onLive = null, styleType = 'paint' } = {}) {
  const d = doc();
  const styles = styleType ? groupedStyles(d, styleType).flatMap((g) => g.styles).map((s) => ({ id: s.id, name: s.name, css: (s.value ?? []).find((p) => p.visible !== false) ? paintCss(s.value.find((p) => p.visible !== false)) : 'transparent' })) : [];
  const colorVars = Object.values(d?.variables?.vars ?? {}).filter((v) => v.type === 'color').map((v) => ({ id: v.id, name: v.name, color: toHex(resolveVariable(d, v.id) ?? '#000000') }));
  const imageSrc = paint?.type === 'image' ? d?.images?.[paint.imageId]?.src ?? null : null;
  const stopLive = popups.on('paint-live', (data) => onLive?.(data.paint));
  try {
    const palettes = (state.settings.customPalettes ?? []).map((p) => ({ name: p.name, colors: p.colors }));
    return await popups.open('color', { paint: clone(paint), title, types, styles, variables: colorVars, colors: documentColors(d, 16), palettes, imageSrc }, { anchor });
  } finally { stopLive?.(); }
}

/** Edits fills.N / strokes.N of the selection with the picker; live while it is open, one undo step at the end. */
async function editPaint(arg, button) {
  const [list, index] = arg.split('.');
  const first = selNodes()[0];
  if (!first) return;
  const original = clone(first[list]?.[Number(index)]);
  if (!original) return;
  const tab = activeTab();
  const before = tab.begin();
  const snapshot = selRefs().map((ref) => [ref, clone(resolvedOf(ref)?.[list])]);
  const writeAll = (paint) => {
    for (const [ref, paints] of snapshot) {
      const next = clone(paints ?? []);
      next[Number(index)] = clone(paint);
      if (splitRef(ref).inInstance) setOverride(tab.doc, ref, { [list]: next });
      else { const n = findNode(tab.doc, ref); if (n) { n[list] = next; if (n.styleIds?.[list === 'fills' ? 'fill' : 'stroke']) delete n.styleIds[list === 'fills' ? 'fill' : 'stroke']; } }
    }
    tab.settle(); tab.touch(); state.view?.render();
  };
  const result = await pickPaint(original, { anchor: anchorBelow(button), onLive: writeAll, title: t(list === 'fills' ? 'design.fill' : 'design.stroke') });
  if (!result || result.cancel) { restore(tab, before); return; }
  if (result.styleId) { restore(tab, before); change('op.style', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n) setNodeStyle(d, n, list === 'fills' ? 'fill' : 'stroke', result.styleId); } }); return; }
  if (result.variableId) { restore(tab, before); change('op.bind', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n) n.bound = { ...(n.bound ?? {}), [`${list}.0`]: result.variableId }; } }); return; }
  let paint = result.paint;
  if (result.chooseImage) {
    const picked = await chooseImageForPaint(paint);
    if (!picked) { restore(tab, before); return; }
    paint = picked.paint;
    tab.doc.images[picked.id] = picked.image;
  }
  writeAll(paint);
  tab.commit(t('op.paint'), before);
  app.afterChange();
}

/** Puts the document back as it was before a live preview (the picker was cancelled). */
function restore(tab, before) {
  restoreSnapshot(tab.doc, before);
  tab.settle();
  tab.touch();
  state.view?.render();
  app.renderRight?.();
}

/** A picture for an image paint: { id, image, paint }. */
async function chooseImageForPaint(paint) {
  const picked = await app.chooseImages?.({ multiple: false });
  const file = picked?.[0];
  if (!file) return null;
  const id = newId('img');
  return { id, image: { src: file.src, width: file.width, height: file.height }, paint: { ...imagePaint(id, paint?.scaleMode ?? 'fill'), opacity: paint?.opacity ?? 1 } };
}

// ───────────────────────── data-act

const ACT = {
  // left panel
  togglePages: () => app.updateSettings({ pagesCollapsed: !state.settings.pagesCollapsed }),
  addPage: () => ops.addPage(),
  toggleLayer: (arg) => { if (state.expanded.has(arg)) state.expanded.delete(arg); else state.expanded.add(arg); app.renderLeft(); },
  toggleLock: (arg) => { ops.select(selRefs().includes(arg) ? selRefs() : [arg], { quiet: true }); ops.toggleFlag('locked'); },
  toggleVisible: (arg) => { ops.select(selRefs().includes(arg) ? selRefs() : [arg], { quiet: true }); ops.toggleFlag('visible'); },
  collapseLayers: () => { state.expanded.clear(); app.renderLeft(); },
  insertComponent: (arg) => ops.insertComponent(arg),
  insertAsset: (arg) => ops.insertAsset(arg),
  toggleInsertGroup: (arg) => {
    const folded = new Set(state.settings.insertFolded ?? []); const open = new Set(state.settings.insertOpen ?? []);
    const now = open.has(arg) ? false : folded.has(arg) || FOLDED_BY_DEFAULT.includes(arg);
    if (now) { folded.delete(arg); open.add(arg); } else { folded.add(arg); open.delete(arg); }
    app.updateSettings({ insertFolded: [...folded], insertOpen: [...open] }, { quiet: true }); app.renderLeft();
  },
  // arg 'fold' folds every group, 'open' opens every group; without one it toggles (fold when any is open).
  foldInsertGroups: (arg) => {
    const all = ['tools', 'components', 'recent', ...ASSET_GROUPS.map((g) => g.id)];
    const anyOpen = all.some((id) => !((state.settings.insertOpen ?? []).includes(id) ? false : (state.settings.insertFolded ?? []).includes(id) || FOLDED_BY_DEFAULT.includes(id)));
    const fold = arg === 'fold' ? true : arg === 'open' ? false : anyOpen;
    app.updateSettings(fold ? { insertFolded: all, insertOpen: [] } : { insertFolded: [], insertOpen: all }, { quiet: true }); app.renderLeft();
  },
  // the user's own palettes (My palettes): made and changed in the palette window
  newPalette: () => editPalette(null),
  editPalette: (arg) => editPalette(String(arg ?? '').replace(PALETTE_PREFIX, '')),
  deletePalette: async (arg) => {
    const id = String(arg ?? '').replace(PALETTE_PREFIX, '');
    const palette = (state.settings.customPalettes ?? []).find((p) => p.id === id);
    if (!palette) return;
    if (state.settings.confirmDelete && (await ask({ title: t('palette.delete'), message: t('palette.deleteConfirm', { name: palette.name || palette.colors.join(' ') }), buttons: [['delete', t('common.delete'), 'danger'], ['cancel', t('common.cancel')]] })) !== 'delete') return;
    app.updateSettings({ customPalettes: removePalette(state.settings.customPalettes, id) }, { quiet: true });
    app.renderLeft();
  },
  removeLibrary: (arg) => app.disableLibrary?.(arg),
  libraries: () => app.openLibraries?.(),
  // styles
  applyStyle: (arg) => {
    const style = doc().styles?.[arg];
    if (!style) return;
    if (!selRefs().length) { notify('info', t('notice.selectFirst')); return; }
    const slot = style.type === 'text' ? 'text' : style.type === 'effect' ? 'effect' : style.type === 'grid' ? 'grid' : 'fill';
    change('op.style', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n && (slot !== 'text' || n.type === 'TEXT')) setNodeStyle(d, n, slot, arg); } });
  },
  editStyle: async (arg, el) => {
    const style = doc().styles?.[arg];
    if (!style) return;
    const name = await prompt({ title: t('styles.edit'), label: t('styles.name'), value: style.name, icon: 'styleColor' });
    if (name === null) return;
    change('op.style', (d) => { const s = d.styles[arg]; if (s && name.trim()) s.name = name.trim(); });
    if (style.type === 'paint' && style.value?.[0]) {
      const tab = activeTab();
      const before = tab.begin();
      const result = await pickPaint(style.value[0], { anchor: el ? anchorBelow(el) : null, styleType: null, onLive: (p) => { tab.doc.styles[arg].value = [p]; tab.settle(); tab.touch(); state.view?.render(); } });
      if (!result || result.cancel || !result.paint) { restore(tab, before); return; }
      tab.doc.styles[arg].value = [result.paint];
      tab.commit(t('op.style'), before);
      app.afterChange();
    }
  },
  deleteStyle: async (arg) => {
    if (state.settings.confirmDelete && (await ask({ title: t('styles.delete'), message: t('styles.deleteConfirm', { name: doc().styles?.[arg]?.name ?? '' }), buttons: [['delete', t('common.delete'), 'danger'], ['cancel', t('common.cancel')]] })) !== 'delete') return;
    change('op.style', (d) => deleteStyle(d, arg));
  },
  newStyle: async (type) => {
    const name = await prompt({ title: t('styles.new'), label: t('styles.name'), value: t(`styles.${type}`), icon: 'styleColor' });
    if (!name) return;
    const first = selNodes()[0];
    const values = {
      paint: first?.fills?.length ? clone(first.fills) : [solid('#7B61FF')],
      text: first?.type === 'TEXT' ? Object.fromEntries(['fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textDecoration'].map((k) => [k, clone(first[k])])) : { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: { unit: 'auto', value: 0 }, letterSpacing: { unit: 'px', value: 0 }, paragraphSpacing: 0, textCase: 'original', textDecoration: 'none' },
      effect: first?.effects?.length ? clone(first.effects) : [{ type: 'dropShadow', color: '#000000', opacity: 0.25, x: 0, y: 4, blur: 12, spread: 0, visible: true }],
      grid: first?.layoutGrids?.length ? clone(first.layoutGrids) : [{ pattern: 'columns', count: 12, gutter: 20, margin: 20, align: 'stretch', color: '#FF000019', visible: true }],
    };
    change('op.style', (d) => createStyle(d, type, name.trim(), values[type]));
  },
  styleMenu: (slot, el) => styleMenu(slot, el),
  detachStyle: (slot) => change('op.style', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n) detachStyle(d, n, slot); } }),
  // components
  gotoMain: () => ops.gotoMain(),
  resetInstance: () => ops.resetSelection(),
  detachInstance: () => ops.detachSelection(),
  createComponent: () => ops.createComponentFromSelection(),
  pushToMain: () => change('op.component', (d) => { const inst = findNode(d, selRefs()[0]); if (inst?.type === 'INSTANCE') pushOverridesToMain(d, inst); }),
  swapInstance: (arg, el) => swapMenu(el),
  removeProperty: (arg) => change('op.property', (d) => { const owner = findNode(d, selRefs()[0]); if (owner) removeProperty(owner, arg); }),
  addVariant: () => change('op.variant', (d) => { const set = findNode(d, selRefs()[0]); if (set?.type === 'COMPONENT_SET') addVariant(d, set); }),
  addProperty: async (arg, el) => {
    const type = await chooseFrom(el, [['boolean', 'check', t('component.typeBoolean')], ['text', 'textLayer', t('component.typeText')], ['instanceSwap', 'componentSwap', t('component.typeSwap')]], t('component.addProperty'));
    if (!type) return;
    const name = await prompt({ title: t('component.addProperty'), label: t('component.propertyName'), value: t(`component.type${type === 'boolean' ? 'Boolean' : type === 'text' ? 'Text' : 'Swap'}`), icon: 'componentCreate' });
    if (!name) return;
    change('op.property', (d) => { const owner = findNode(d, selRefs()[0]); if (owner) addProperty(owner, type, name.trim()); });
  },
  newPropertyFor: async (field) => {
    const ref = selRefs()[0];
    const owner = propertyOwner(doc(), ref);
    if (!owner) return;
    const type = field === 'visible' ? 'boolean' : field === 'characters' ? 'text' : 'instanceSwap';
    const name = await prompt({ title: t('component.newProperty'), label: t('component.propertyName'), value: resolvedOf(ref)?.name ?? '', icon: 'componentCreate' });
    if (!name) return;
    const current = resolvedOf(ref);
    change('op.property', (d) => {
      const o = findNode(d, owner.id);
      const layer = findNode(d, ref);
      if (!o || !layer) return;
      const value = field === 'visible' ? current?.visible !== false : field === 'characters' ? current?.characters ?? '' : current?.mainId ?? null;
      const id = addProperty(o, type, name.trim(), value);
      bindProperty(layer, field, id);
    });
  },
  // geometry
  toggleProportions: () => setOnSelection('constrainProportions', !selNodes().every((n) => n.constrainProportions)),
  flipH: () => ops.flipSelection('h'),
  flipV: () => ops.flipSelection('v'),
  independentCorners: () => change('op.radius', (d) => {
    for (const ref of selRefs()) {
      const n = findNode(d, ref);
      if (!n) continue;
      if (Array.isArray(n.cornerRadii)) { n.cornerRadius = n.cornerRadii[0] ?? 0; delete n.cornerRadii; } else n.cornerRadii = [0, 1, 2, 3].map(() => n.cornerRadius ?? 0);
    }
  }),
  toggleClip: () => setOnSelection('clipsContent', !selNodes().every((n) => n.clipsContent)),
  toggleWrap: () => setOnSelection('layoutWrap', !selNodes().every((n) => n.layoutWrap)),
  autoAlign: (arg) => { const [primary, counter] = arg.split(':'); change('op.autoLayout', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (!n) continue; if (n.primaryAxisAlign !== 'spaceBetween') n.primaryAxisAlign = primary; n.counterAxisAlign = counter; } }); },
  addAutoLayout: () => change('op.autoLayout', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n && FRAME_LIKE.has(n.type)) addAutoLayout(n, null, measure); } }),
  removeAutoLayout: () => ops.removeAutoLayout(),
  constraint: (arg) => { const [axis, value] = arg.split(':'); const first = selNodes()[0]?.constraints ?? {}; const cur = first[axis]; const both = axis === 'h' ? 'leftRight' : 'topBottom'; const pair = axis === 'h' ? ['left', 'right'] : ['top', 'bottom']; let next = value; if (pair.includes(value) && pair.includes(cur) && cur !== value) next = both; else if (cur === both && pair.includes(value)) next = pair.find((x) => x !== value); setOnSelection(`constraints.${axis}`, next, { label: 'op.constraints' }); },
  // paints
  editPaint: (arg, el) => editPaint(arg, el),
  togglePaint: (arg) => { const p = getPath(selNodes()[0] ?? {}, arg); setOnSelection(`${arg}.visible`, p?.visible === false); },
  removePaint: (arg) => { const [list, i] = arg.split('.'); setListOnSelection(list, (items) => items.filter((_, k) => k !== Number(i))); },
  addPaint: (list) => setListOnSelection(list, (items) => [...items, list === 'fills' ? solid(items.length ? '#000000' : '#D9D9D9', items.length ? 0.2 : 1) : solid('#000000')]),
  bindVariable: (arg, el) => bindVariableMenu(el),
  unbindVariable: (field) => change('op.bind', (d) => { for (const ref of selRefs()) { const n = findNode(d, ref); if (n?.bound) delete n.bound[field]; } }),
  // effects, grids, colours
  addEffect: () => setListOnSelection('effects', (items) => [...items, { type: 'dropShadow', color: '#000000', opacity: 0.25, x: 0, y: 4, blur: 4, spread: 0, visible: true }]),
  toggleEffect: (i) => { const e = selNodes()[0]?.effects?.[Number(i)]; setOnSelection(`effects.${i}.visible`, e?.visible === false); },
  removeEffect: (i) => setListOnSelection('effects', (items) => items.filter((_, k) => k !== Number(i))),
  editEffectColor: async (i, el) => {
    const e = selNodes()[0]?.effects?.[Number(i)];
    if (!e) return;
    const result = await pickPaint(solid(e.color ?? '#000000', e.opacity ?? 0.25), { anchor: anchorBelow(el), types: ['solid'], styleType: null });
    if (!result?.paint || result.cancel) return;
    setListOnSelection('effects', (items) => items.map((x, k) => (k === Number(i) ? { ...x, color: toHex(result.paint.color), opacity: result.paint.opacity ?? 1 } : x)));
  },
  addGrid: () => setListOnSelection('layoutGrids', (items) => [...items, { pattern: 'grid', size: 10, color: '#FF000019', visible: true }]),
  toggleGrid: (i) => { const g = selNodes()[0]?.layoutGrids?.[Number(i)]; setOnSelection(`layoutGrids.${i}.visible`, g?.visible === false); },
  removeGrid: (i) => setListOnSelection('layoutGrids', (items) => items.filter((_, k) => k !== Number(i))),
  replaceColor: async (color, el) => {
    const result = await pickPaint(solid(color), { anchor: anchorBelow(el), types: ['solid'], styleType: null });
    if (!result?.paint || result.cancel) return;
    const to = result.paint.color;
    change('op.paint', (d) => {
      const visit = (n) => { for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) if (p.type === 'solid' && toHex(p.color) === toHex(color)) p.color = to; for (const c of n.children ?? []) visit(c); };
      for (const ref of selRefs()) { const n = findNode(d, ref); if (n) visit(n); }
    });
  },
  // Document colours (Design tab with nothing selected): one colour changed everywhere in the file — fills,
  // strokes and gradient stops on every page, each keeping its own transparency.
  replaceDocColor: async (color, el) => {
    const from = toHex(color);
    const result = await pickPaint(solid(from), { anchor: anchorBelow(el), types: ['solid'], styleType: null });
    if (!result?.paint || result.cancel) return;
    const to = toHex(result.paint.color);
    if (to === from) return;
    const recolor = (value) => (value && toHex(value) === from ? `${to}${toHex(value, true).slice(7)}` : value);
    change('op.paint', (d) => {
      const visit = (n) => {
        for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) {
          if (!p) continue;
          if (p.type === 'solid') p.color = recolor(p.color);
          for (const stop of p.stops ?? []) stop.color = recolor(stop.color);
        }
        for (const c of n.children ?? []) visit(c);
      };
      for (const page of d.pages ?? []) for (const n of page.children ?? []) visit(n);
    });
  },
  addExport: () => setListOnSelection('exports', (items) => [...items, { format: 'png', scale: items.length ? 2 : 1, suffix: items.length ? '@2x' : '' }]),
  removeExport: (i) => setListOnSelection('exports', (items) => items.filter((_, k) => k !== Number(i))),
  exportLayers: () => app.exportLayers?.(),
  toggleItalic: () => setOnSelection('italic', !selNodes().every((n) => n.italic)),
  // page and prototype
  pageBackground: async (arg, el) => {
    const page = activeTab().page;
    const tab = activeTab();
    const before = tab.begin();
    const result = await pickPaint(solid(page.background ?? '#F5F5F5'), { anchor: anchorBelow(el), types: ['solid'], styleType: null, onLive: (p) => { tab.page.background = toHex(p.color); tab.touch(); state.view?.render(); } });
    if (!result?.paint || result.cancel) { restore(tab, before); return; }
    tab.page.background = toHex(result.paint.color);
    tab.commit(t('op.pageBackground'), before);
    app.afterChange();
  },
  openVariables: () => app.showRightTab?.('variables'),
  protoBackground: async (arg, el) => {
    const result = await pickPaint(solid(activeTab().page.prototype?.background ?? '#1E1E1E'), { anchor: anchorBelow(el), types: ['solid'], styleType: null });
    if (!result?.paint || result.cancel) return;
    change('op.device', (d, page) => { page.prototype = { ...(page.prototype ?? {}), background: toHex(result.paint.color) }; });
  },
  playFlow: (id) => app.playPrototype?.({ flowId: id }),
  removeFlow: (id) => change('op.flow', (d, page) => { page.flows = (page.flows ?? []).filter((f) => f.id !== id); }),
  addFlow: () => change('op.flow', (d, page) => { const ref = selRefs()[0]; if (ref) addFlow(page, ref, resolvedOf(ref)?.name ?? null); }),
  addInteraction: () => setListOnSelection('interactions', (items) => [...items, createInteraction('click')], 'op.interaction'),
  removeInteraction: (i) => setListOnSelection('interactions', (items) => items.filter((_, k) => k !== Number(i)), 'op.interaction'),
  // inspect
  codeLanguage: (lang) => app.updateSettings({ codeLanguage: lang }),
  copyCode: async () => { const n = selNodes()[0]; if (n) { await native.clipboardWrite(codeFor(n, state.settings.codeLanguage ?? 'css')); notify('info', t('notice.copied')); } },
  copyHtml: async () => { const n = selNodes()[0]; if (n) { await native.clipboardWrite(htmlFor(n)); notify('info', t('notice.copied')); } },
  copySvg: async () => { const n = selNodes()[0]; if (n) { await native.clipboardWrite(layerSvg(doc(), n, { measure }).svg); notify('info', t('notice.copied')); } },
  // comments
  gotoComment: (id) => ops.gotoComment(id),
  resolveComment: (id) => change('op.comment', (d) => { const c = d.comments.find((x) => x.id === id); resolveComment(d, id, !c?.resolved); }),
  deleteComment: (id) => change('op.comment', (d) => deleteComment(d, id)),
  react: (id, el) => change('op.comment', (d) => reactComment(d, id, el.dataset.emoji, state.settings.authorName || t('comments.anonymous'))),
  sendReply: (id, el) => {
    const input = el.closest('.dz-comment')?.querySelector(`[data-reply="${CSS.escape(id)}"]`);
    const text = input?.value.trim();
    if (!text) return;
    change('op.comment', (d) => replyComment(d, id, state.settings.authorName || t('comments.anonymous'), text));
  },
  // versions
  saveVersion: async () => {
    const name = await prompt({ title: t('history.save'), label: t('history.name'), value: '', icon: 'versionHistory' });
    if (name === null) return;
    change('op.version', (d) => saveVersion(d, name.trim(), '', state.settings.authorName));
    notify('info', t('notice.versionSaved'));
  },
  restoreVersion: async (id) => {
    if ((await ask({ title: t('history.restore'), message: t('history.restoreConfirm'), buttons: [['restore', t('history.restore'), 'primary'], ['cancel', t('common.cancel')]] })) !== 'restore') return;
    change('op.restoreVersion', (d) => restoreVersion(d, id));
    app.selectionChanged?.();
  },
  duplicateVersion: (id) => { const copy = versionDocument(doc(), id); if (copy) app.openDocument?.(copy, { name: copy.name }); },
  deleteVersion: (id) => change('op.version', (d) => { d.versions = (d.versions ?? []).filter((v) => v.id !== id); }),
  // variables
  addCollection: async () => {
    const name = await prompt({ title: t('variables.addCollection'), label: t('variables.collectionName'), value: t('variables.collection'), icon: 'variables' });
    if (!name) return;
    const col = change('op.variable', (d) => createCollection(d, name.trim(), [t('variables.mode1')]));
    if (col) { state.variableCollection = col.id; app.renderBottom?.(); }
  },
  pickCollection: (id) => { state.variableCollection = id; app.renderBottom?.(); app.renderRight?.(); },
  // bottom panel: lists that show a layer or open the right panel to change something
  gotoLayer: (ref, el) => ops.goTo(ref, el?.dataset.page || null),
  editVariablesRight: (id) => { if (id) state.variableCollection = id; app.showRightTab?.('variables'); },
  screenAdd: () => ops.addScreen(),
  clearLog: () => { state.noticeLog = []; app.renderBottom?.(); },
  bottomTab: (id) => { document.activeElement?.blur?.(); app.updateSettings({ bottomTab: id, showBottomPanel: true }); },
  exportTokens: () => app.exportTokens?.(),
  removeMode: (mid) => change('op.variable', (d) => removeMode(d, currentCollection(), mid)),
  addMode: () => change('op.variable', (d) => addMode(d, currentCollection(), '')),
  aliasVariable: (vid, el) => aliasMenu(vid, el),
  unaliasVariable: (vid, el) => change('op.variable', (d) => { const v = d.variables.vars[vid]; const mid = el.dataset.mode; if (v) v.values[mid] = resolveVariable(d, vid, { [v.collectionId]: mid }); }),
  deleteVariable: (vid) => change('op.variable', (d) => deleteVariable(d, vid)),
  addVariable: (type) => {
    const col = currentCollection();
    if (!col) return;
    const base = { color: 'Color', number: 'Number', string: 'String', boolean: 'Boolean' }[type];
    const existing = new Set(variablesIn(doc(), col).map((v) => v.name));
    let name = base; for (let i = 2; existing.has(name); i++) name = `${base} ${i}`;
    change('op.variable', (d) => createVariable(d, col, name, type, type === 'color' ? '#7B61FF' : undefined));
  },
  editVariableColor: async (vid, el) => {
    const v = doc().variables.vars[vid];
    const mid = el.dataset.mode;
    if (!v) return;
    const result = await pickPaint(solid(toHex(resolveVariable(doc(), vid, { [v.collectionId]: mid }) ?? '#000000')), { anchor: anchorBelow(el), types: ['solid'], styleType: null });
    if (!result?.paint || result.cancel) return;
    change('op.variable', (d) => { d.variables.vars[vid].values[mid] = toHex(result.paint.color, true); });
  },
  toggleSection: (id) => { if (state.collapsedSections.has(id)) state.collapsedSections.delete(id); else state.collapsedSections.add(id); app.renderRight(); },
};

const currentCollection = () => state.variableCollection ?? doc()?.variables?.collections?.[0]?.id ?? null;

/** Replaces a list field (fills, effects …) on every selected layer. */
export function setListOnSelection(list, fn, label = 'op.property') {
  change(label, (d) => {
    for (const ref of selRefs()) {
      if (splitRef(ref).inInstance) { const shown = resolvedOf(ref); if (shown) setOverride(d, ref, { [list]: fn(clone(shown[list] ?? [])) }); continue; }
      const n = findNode(d, ref);
      if (!n) continue;
      n[list] = fn(clone(n[list] ?? []));
      const slot = { fills: 'fill', strokes: 'stroke', effects: 'effect', layoutGrids: 'grid' }[list];
      if (slot && n.styleIds?.[slot]) delete n.styleIds[slot];
    }
  });
}

/** A button with data-act was pressed. */
export async function runAct(button, event = null) {
  const act = button.dataset.act;
  const fn = ACT[act];
  if (!fn) return;
  try {
    await fn(button.dataset.arg ?? '', button, event);
  } catch (error) {
    showError('error.command', error, act);
  }
}

// ───────────────────────── small menus

async function chooseFrom(anchorEl, rows, title) {
  let chosen = null;
  const handlers = {};
  const items = rows.map(([id, glyph, label]) => { handlers[`custom:${id}`] = () => { chosen = id; }; return { id: `custom:${id}`, label, icon: glyph }; });
  await app.showMenu(items, anchorEl ? anchorBelow(anchorEl) : null, 'context', { handlers, header: { icon: 'plus', title } });
  return chosen;
}

async function styleMenu(slot, el) {
  const d = doc();
  const type = SLOT_TYPES[slot];
  const styles = groupedStyles(d, type).flatMap((g) => g.styles);
  const handlers = {};
  const items = styles.map((s) => { handlers[`custom:s:${s.id}`] = () => change('op.style', (dd) => { for (const ref of selRefs()) { const n = findNode(dd, ref); if (n) setNodeStyle(dd, n, slot, s.id); } }); return { id: `custom:s:${s.id}`, label: s.name, icon: type === 'text' ? 'styleText' : type === 'effect' ? 'styleEffect' : type === 'grid' ? 'styleGrid' : 'styleColor' }; });
  if (items.length) items.push({ separator: true });
  handlers['custom:create'] = async () => {
    const name = await prompt({ title: t('styles.createFrom'), label: t('styles.name'), value: '', icon: 'styleColor' });
    if (!name) return;
    change('op.style', (dd) => { const n = findNode(dd, selRefs()[0]); if (n) styleFromNode(dd, n, slot, name.trim()); });
  };
  items.push({ id: 'custom:create', label: t('styles.createFrom'), icon: 'plus' });
  await app.showMenu(items, anchorBelow(el), 'context', { handlers, header: { icon: 'styleColor', title: t('styles.pick') } });
}

async function swapMenu(el) {
  const d = doc();
  const handlers = {};
  const all = [...components(d).map((c) => ({ id: c.node.id, name: c.set ? `${c.set.name} / ${c.node.name}` : c.node.name })), ...(d.libraries ?? []).flatMap((lib) => (lib.components ?? []).map((c) => ({ id: c.id, name: `${lib.name} / ${c.setName ? `${c.setName} / ` : ''}${c.name}` })))];
  const items = all.slice(0, 200).map((c) => { handlers[`custom:${c.id}`] = () => change('op.swap', (dd) => { const ref = selRefs()[0]; if (splitRef(ref).inInstance) setOverride(dd, ref, { mainId: c.id }); else { const inst = findNode(dd, ref); if (inst) swapInstance(dd, inst, c.id); } }); return { id: `custom:${c.id}`, label: c.name, icon: 'componentLayer' }; });
  await app.showMenu(items, anchorBelow(el), 'context', { handlers, header: { icon: 'componentSwap', title: t('component.swap') } });
}

async function bindVariableMenu(el) {
  const field = el.dataset.field;
  const vtype = el.dataset.vtype;
  const d = doc();
  const vars = Object.values(d.variables?.vars ?? {}).filter((v) => v.type === vtype);
  const handlers = {};
  const items = vars.map((v) => { handlers[`custom:${v.id}`] = () => change('op.bind', (dd) => { for (const ref of selRefs()) { const n = findNode(dd, ref); if (n) n.bound = { ...(n.bound ?? {}), [field]: v.id }; } }); const col = d.variables.collections.find((c) => c.id === v.collectionId); return { id: `custom:${v.id}`, label: `${col ? `${col.name} / ` : ''}${v.name}`, icon: 'variableBind' }; });
  if (!items.length) { notify('info', t('variables.noneOfType')); return; }
  handlers['custom:none'] = () => change('op.bind', (dd) => { for (const ref of selRefs()) { const n = findNode(dd, ref); if (n?.bound) delete n.bound[field]; } });
  items.push({ separator: true }, { id: 'custom:none', label: t('variables.unbind'), icon: 'close' });
  await app.showMenu(items, anchorBelow(el), 'context', { handlers, header: { icon: 'variableBind', title: t('design.bindVariable') } });
}

async function aliasMenu(vid, el) {
  const d = doc();
  const v = d.variables.vars[vid];
  if (!v) return;
  const handlers = {};
  const items = Object.values(d.variables.vars).filter((x) => x.type === v.type && x.id !== vid).map((x) => { handlers[`custom:${x.id}`] = () => change('op.variable', (dd) => { const target = dd.variables.vars[vid]; const col = dd.variables.collections.find((c) => c.id === target.collectionId); for (const m of col?.modes ?? []) target.values[m.id] = { alias: x.id }; }); return { id: `custom:${x.id}`, label: x.name, icon: 'variableBind' }; });
  if (!items.length) { notify('info', t('variables.noneOfType')); return; }
  await app.showMenu(items, anchorBelow(el), 'context', { handlers, header: { icon: 'variableBind', title: t('variables.alias') } });
}

export { ACT };
