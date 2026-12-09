// Shared styles: colour (paint), text, effect and layout-grid styles kept in the document. A layer
// that uses a style keeps only its id (node.styleIds.fill / stroke / text / effect / grid); the
// values come from the style when the layer is drawn, so changing the style changes every user.
import { clone, newId, walk } from './model.js';

export const STYLE_TYPES = ['paint', 'text', 'effect', 'grid'];
export const TEXT_STYLE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textDecoration'];
/** Which layer field a style slot fills. */
export const SLOT_FIELDS = { fill: 'fills', stroke: 'strokes', effect: 'effects', grid: 'layoutGrids' };
export const SLOT_TYPES = { fill: 'paint', stroke: 'paint', effect: 'effect', grid: 'grid', text: 'text' };

export function createStyle(doc, type, name, value, description = '') {
  const style = { id: newId('s'), type, name: String(name || type), description, value: clone(value) };
  doc.styles = doc.styles ?? {};
  doc.styles[style.id] = style;
  return style;
}

/** The value a layer takes from a style (text styles: the font fields). */
export function styleValue(style) {
  return clone(style?.value);
}

/** A style from a layer's current values. */
export function styleFromNode(doc, node, slot, name) {
  const type = SLOT_TYPES[slot];
  const value = type === 'text' ? Object.fromEntries(TEXT_STYLE_KEYS.map((k) => [k, clone(node[k])])) : clone(node[SLOT_FIELDS[slot]] ?? []);
  const style = createStyle(doc, type, name, value);
  node.styleIds = { ...(node.styleIds ?? {}), [slot]: style.id };
  return style;
}

/** Puts a style's values into a layer (in place); used when drawing and when applying. */
export function applyStyles(doc, node) {
  const ids = node.styleIds;
  if (!ids) return node;
  for (const [slot, id] of Object.entries(ids)) {
    const style = doc.styles?.[id];
    if (!style) continue;
    if (slot === 'text') Object.assign(node, styleValue(style));
    else if (SLOT_FIELDS[slot]) node[SLOT_FIELDS[slot]] = styleValue(style);
  }
  return node;
}

/** Sets (or with null removes) the style of a slot on a layer, taking its values. */
export function setNodeStyle(doc, node, slot, styleId) {
  if (!styleId) { if (node.styleIds) delete node.styleIds[slot]; return node; }
  node.styleIds = { ...(node.styleIds ?? {}), [slot]: styleId };
  return applyStyles(doc, node);
}

/** Keeps the values, forgets the style. */
export function detachStyle(doc, node, slot) {
  applyStyles(doc, node);
  if (node.styleIds) delete node.styleIds[slot];
  return node;
}

/** Layers that use a style. */
export function styleUsers(doc, styleId) {
  const list = [];
  walk(doc, (n) => { if (Object.values(n.styleIds ?? {}).includes(styleId)) list.push(n); });
  return list;
}

/** Deletes a style; its users keep the values. */
export function deleteStyle(doc, styleId) {
  walk(doc, (n) => { for (const [slot, id] of Object.entries(n.styleIds ?? {})) if (id === styleId) detachStyle(doc, n, slot); });
  delete doc.styles[styleId];
}

/** Styles of a type grouped by the folder part of their names ("Brand/Primary" → "Brand"). */
export function groupedStyles(doc, type) {
  const groups = new Map();
  for (const style of Object.values(doc.styles ?? {}).filter((s) => s.type === type).sort((a, b) => a.name.localeCompare(b.name))) {
    const at = style.name.lastIndexOf('/');
    const folder = at > 0 ? style.name.slice(0, at) : '';
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(style);
  }
  return [...groups.entries()].map(([folder, styles]) => ({ folder, styles }));
}

export const styleLeafName = (style) => String(style?.name ?? '').split('/').pop();
