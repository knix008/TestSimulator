// Variables: named values (colour, number, string, boolean) in collections with modes (Light / Dark,
// Mobile / Desktop …). Layers bind fields to variables (node.bound = { 'fills.0': id, width: id … });
// a frame or page picks a mode per collection (variableModes) for everything inside it. In a
// prototype, actions can change variables at run time (`runtime`, never saved).
import { newId, walk } from './model.js';
import { toHex } from './paint.js';

export const VARIABLE_TYPES = ['color', 'number', 'string', 'boolean'];
/** Fields that can be bound, with the variable type they take. */
export const BINDABLE = {
  'fills.0': 'color', 'strokes.0': 'color', width: 'number', height: 'number', opacity: 'number', cornerRadius: 'number', strokeWeight: 'number',
  itemSpacing: 'number', counterAxisSpacing: 'number', 'padding.t': 'number', 'padding.r': 'number', 'padding.b': 'number', 'padding.l': 'number',
  minWidth: 'number', maxWidth: 'number', minHeight: 'number', maxHeight: 'number',
  fontSize: 'number', fontWeight: 'number', paragraphSpacing: 'number', characters: 'string', fontFamily: 'string', visible: 'boolean',
};

const vars = (doc) => (doc.variables ??= { collections: [], vars: {} });

export function createCollection(doc, name = 'Collection', modeNames = ['Mode 1']) {
  const modes = modeNames.map((n) => ({ id: newId('m'), name: n }));
  const collection = { id: newId('c'), name, modes, defaultModeId: modes[0].id };
  vars(doc).collections.push(collection);
  return collection;
}

export function addMode(doc, collectionId, name) {
  const c = collectionById(doc, collectionId);
  if (!c) return null;
  const mode = { id: newId('m'), name: name || `Mode ${c.modes.length + 1}` };
  c.modes.push(mode);
  // New modes start with the default mode's values.
  for (const v of variablesIn(doc, collectionId)) v.values[mode.id] = structuredCloneSafe(v.values[c.defaultModeId]);
  return mode;
}

export function removeMode(doc, collectionId, modeId) {
  const c = collectionById(doc, collectionId);
  if (!c || c.modes.length < 2) return false;
  c.modes = c.modes.filter((m) => m.id !== modeId);
  if (c.defaultModeId === modeId) c.defaultModeId = c.modes[0].id;
  for (const v of variablesIn(doc, collectionId)) delete v.values[modeId];
  walk(doc, (n) => { if (n.variableModes?.[collectionId] === modeId) delete n.variableModes[collectionId]; });
  for (const page of doc.pages) if (page.variableModes?.[collectionId] === modeId) delete page.variableModes[collectionId];
  return true;
}

const structuredCloneSafe = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

export function createVariable(doc, collectionId, name, type, value) {
  const c = collectionById(doc, collectionId);
  if (!c) throw new Error('No such collection');
  const v = { id: newId('v'), name, collectionId, type, description: '', values: {} };
  for (const m of c.modes) v.values[m.id] = structuredCloneSafe(value ?? defaultValue(type));
  vars(doc).vars[v.id] = v;
  return v;
}

export const defaultValue = (type) => ({ color: '#000000', number: 0, string: '', boolean: true })[type];
export const collectionById = (doc, id) => vars(doc).collections.find((c) => c.id === id) ?? null;
export const variablesIn = (doc, collectionId) => Object.values(vars(doc).vars).filter((v) => v.collectionId === collectionId);
export const variableById = (doc, id) => vars(doc).vars[id] ?? null;

export function deleteVariable(doc, id) {
  delete vars(doc).vars[id];
  // Aliases to it fall back to the plain value they had; bindings are removed (the layers keep their values).
  walk(doc, (n) => { for (const [k, v] of Object.entries(n.bound ?? {})) if (v === id) delete n.bound[k]; });
}

export function deleteCollection(doc, id) {
  for (const v of variablesIn(doc, id)) deleteVariable(doc, v.id);
  vars(doc).collections = vars(doc).collections.filter((c) => c.id !== id);
}

/**
 * A variable's value in a mode context ({ collectionId: modeId }), following aliases, with run-time
 * values (prototype actions) taking precedence.
 */
export function resolveVariable(doc, id, modes = {}, runtime = null, depth = 0) {
  if (runtime && Object.prototype.hasOwnProperty.call(runtime, id)) return runtime[id];
  const v = variableById(doc, id);
  if (!v || depth > 10) return undefined;
  const c = collectionById(doc, v.collectionId);
  const modeId = modes[v.collectionId] ?? c?.defaultModeId;
  let value = v.values[modeId];
  if (value === undefined) value = v.values[c?.defaultModeId];
  if (value && typeof value === 'object' && value.alias) return resolveVariable(doc, value.alias, modes, runtime, depth + 1);
  return value;
}

/** Writes the bound variables' values into a layer (a copy being drawn). */
export function applyBindings(doc, node, modes = {}, runtime = null) {
  for (const [field, id] of Object.entries(node.bound ?? {})) {
    const value = resolveVariable(doc, id, modes, runtime);
    if (value === undefined) continue;
    if (field === 'fills.0' || field === 'strokes.0') {
      const key = field.split('.')[0];
      const list = node[key] ?? [];
      const paint = list[0]?.type === 'solid' ? list[0] : { type: 'solid', opacity: 1, visible: true };
      node[key] = [{ ...paint, type: 'solid', color: toHex(value) }, ...list.slice(1)];
    } else if (field.startsWith('padding.')) node.padding = { ...(node.padding ?? {}), [field.slice(8)]: Number(value) || 0 };
    else if (field === 'opacity') node.opacity = Math.max(0, Math.min(1, Number(value) > 1 ? Number(value) / 100 : Number(value)));
    else if (field === 'visible') node.visible = Boolean(value);
    else if (field === 'characters' || field === 'fontFamily') node[field] = String(value);
    else node[field] = Number(value) || 0;
  }
  return node;
}

/** The mode context inside a layer: the page's, then every ancestor's choices on top. */
export function modesFor(page, chain) {
  const modes = { ...(page?.variableModes ?? {}) };
  for (const n of chain) Object.assign(modes, n.variableModes ?? {});
  return modes;
}

/** Evaluates a simple prototype condition: "variable op value" (op: == != > < >= <=). */
export function evaluateCondition(doc, condition, modes, runtime) {
  if (!condition?.variableId) return true;
  const left = resolveVariable(doc, condition.variableId, modes, runtime);
  const right = condition.value;
  const num = (x) => (typeof x === 'number' ? x : Number(x));
  switch (condition.op) {
    case '!=': return String(left) !== String(right);
    case '>': return num(left) > num(right);
    case '<': return num(left) < num(right);
    case '>=': return num(left) >= num(right);
    case '<=': return num(left) <= num(right);
    default: return String(left) === String(right);
  }
}

/** Variables as design tokens (JSON, the W3C draft format). */
export function exportTokens(doc) {
  const out = {};
  for (const c of vars(doc).collections) {
    const group = (out[c.name] = {});
    for (const m of c.modes) {
      const modeGroup = c.modes.length > 1 ? (group[m.name] = {}) : group;
      for (const v of variablesIn(doc, c.id)) {
        let target = modeGroup;
        const parts = v.name.split('/');
        for (const part of parts.slice(0, -1)) target = target[part] ??= {};
        target[parts.at(-1)] = { $type: { color: 'color', number: 'number', string: 'string', boolean: 'boolean' }[v.type], $value: resolveVariable(doc, v.id, { [c.id]: m.id }) };
      }
    }
  }
  return out;
}
