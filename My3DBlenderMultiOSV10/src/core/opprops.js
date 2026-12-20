// Short ways to write an operator's settings, and the polls many share.
import { activeObject } from './doc.js';

export const num = (name, en, ko, def, min, max, step = 0.1) => ({ name, en, ko, type: 'number', def, min, max, step });
export const int = (name, en, ko, def, min, max) => ({ name, en, ko, type: 'int', def, min, max, step: 1 });
export const bool = (name, en, ko, def = false) => ({ name, en, ko, type: 'bool', def });
export const choice = (name, en, ko, def, options) => ({ name, en, ko, type: 'enum', def, options });
export const vec = (name, en, ko, def = [0, 0, 0], step = 0.1) => ({ name, en, ko, type: 'vec3', def, step });
/** Any of a list of names: a set. */
export const flags = (name, en, ko, def, options) => ({ name, en, ko, type: 'flags', def, options });
export const text = (name, en, ko, def = '') => ({ name, en, ko, type: 'string', def });
/** A value only menus, keys and scripts give: no row in the last-operation panel. */
export const given = (name, def = '', type = typeof def === 'number' ? 'int' : typeof def === 'boolean' ? 'bool' : 'string') => ({ name, type, def, hidden: true });

export const active = (ctx) => activeObject(ctx.doc);
export const hasActive = (ctx) => Boolean(active(ctx));
export const inObject = (ctx) => ctx.doc.mode === 'OBJECT';
export const hasSelected = (ctx) => inObject(ctx) && ctx.doc.selected.length > 0;
export const meshActive = (ctx) => active(ctx)?.type === 'MESH';
export const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && meshActive(ctx);
export const ofType = (...types) => (ctx) => types.includes(active(ctx)?.type);
/** Whether a set of names holds one: sets come as lists, as sets from scripts, or as one name. */
export const holds = (set, name) => (typeof set === 'string' ? set === name : set instanceof Set ? set.has(name) : Boolean(set?.includes?.(name)));
/** 'Name.001' for a name that is taken. */
export function freeName(taken, name) {
  const held = new Set(taken);
  if (!held.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!held.has(c)) return c; }
}
