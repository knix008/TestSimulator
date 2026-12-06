// Macro recording as Python: the lines the recorder writes for what the user does (objects made, properties
// changed, commands run). The JavaScript recorder in app.js keeps its own lines; this gives the same actions
// in the Python API (App, Gui).
import { propDef, typeOf, defaultProps } from '../core/types.js';
import { normalizePlacement } from '../core/placement.js';
import { scriptTypeName } from './typemap.js';

const num = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return `${Math.round(n * 1e9) / 1e9}`;
};
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
const vector = (v) => `App.Vector(${(v ?? [0, 0, 0]).slice(0, 3).map(num).join(', ')})`;
const objRef = (name) => `App.ActiveDocument.getObject(${str(name)})`;

/** A Python literal of plain data (JSON-like). */
export function pyLiteral(value) {
  if (value === null || value === undefined) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (typeof value === 'number') return num(value);
  if (typeof value === 'string') return str(value);
  if (Array.isArray(value)) return `[${value.map(pyLiteral).join(', ')}]`;
  if (typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${str(k)}: ${pyLiteral(v)}`).join(', ')}}`;
  return 'None';
}

/** A property value as Python, by the property's kind. */
export function pyValue(def, value) {
  const k = def?.kind;
  if (value == null) return 'None';
  switch (k) {
    case 'length': case 'angle': case 'float': case 'percent': return num(value);
    case 'int': return `${Math.round(Number(value) || 0)}`;
    case 'bool': return value ? 'True' : 'False';
    case 'vector': return vector(value);
    case 'vectorList': return `[${value.map(vector).join(', ')}]`;
    case 'placement': {
      const p = normalizePlacement(value);
      return `App.Placement(${vector(p.base)}, App.Rotation(${vector(p.axis)}, ${num(p.angle)}))`;
    }
    case 'color': return str(value);
    case 'link': return objRef(value);
    case 'linkList': return `[${value.map(objRef).join(', ')}]`;
    case 'linkSub': return `(${objRef(value.obj)}, ${pyLiteral(value.subs ?? [])})`;
    case 'linkSubList': return `[${value.map((v) => `(${objRef(v.obj)}, ${pyLiteral(v.subs ?? [])})`).join(', ')}]`;
    default: return pyLiteral(value);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Lines that make an object of `type` with `props` (those that differ from the type's defaults). */
export function pyCreate(type, props = {}, name = null) {
  const def = typeOf(type);
  const base = defaultProps(type);
  const lines = [`_obj = App.ActiveDocument.addObject(${str(scriptTypeName(type))}, ${str(name ?? def?.base ?? 'Object')})`];
  for (const [key, value] of Object.entries(props ?? {})) {
    const d = propDef(type, key);
    if (!d || d.readOnly || same(base[key], value)) continue;
    lines.push(`_obj.${key} = ${pyValue(d, value)}`);
  }
  lines.push('App.ActiveDocument.recompute()');
  return lines.join('\n');
}

/** A property change of an object (data or view). */
export function pySetProp(type, name, key, value, { view = false } = {}) {
  const d = propDef(type, key);
  if (view) return `App.ActiveDocument.getObject(${str(name)}).ViewObject.${key} = ${pyValue(d, value)}`;
  return `App.ActiveDocument.getObject(${str(name)}).${key} = ${pyValue(d, value)}\nApp.ActiveDocument.recompute()`;
}

/** The final values of an object's properties (a task panel closed with OK). */
export function pyFinal(obj) {
  const base = defaultProps(obj.type);
  const lines = [];
  for (const [key, value] of Object.entries(obj.props ?? {})) {
    const d = propDef(obj.type, key);
    if (!d || d.readOnly || same(base[key], value)) continue;
    lines.push(`App.ActiveDocument.getObject(${str(obj.name)}).${key} = ${pyValue(d, value)}`);
  }
  if (lines.length) lines.push('App.ActiveDocument.recompute()');
  return lines.join('\n');
}

/** A command run from a toolbar or menu. */
export const pyCommand = (id) => `Gui.runCommand(${str(id)})`;

/** The whole recorded macro. */
export function pyMacro(lines, { title = 'MyOpenCAD macro', date = new Date().toISOString() } = {}) {
  return `# ${title} — ${date}\n# -*- coding: utf-8 -*-\nimport App\nimport Gui\n\n${lines.filter(Boolean).join('\n')}\n`;
}
