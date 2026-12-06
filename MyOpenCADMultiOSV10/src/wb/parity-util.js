// Small helpers the workbench additions share: more properties on a type defined elsewhere, and the
// workbench's toolbars and menus grown by a few commands.
import { typeOf } from '../core/types.js';
import { WORKBENCHES } from './registry.js';

/** Adds properties to an existing type (skipping keys it has): its list and its lookup both learn them. */
export function addProps(typeId, ...props) {
  const def = typeOf(typeId);
  if (!def) return null;
  for (const p of props) {
    if (def.propMap.has(p.key)) continue;
    def.props.push(p);
    def.propMap.set(p.key, p);
  }
  return def;
}

/** Adds a toolbar and menu items to a workbench once: { toolbar: { id, ko, en, items }, menu: [items] (into its first menu) }. */
export function extendWorkbench(id, { toolbars = [], menu = [], into = null } = {}) {
  const wb = WORKBENCHES.get(id);
  if (!wb) return null;
  wb.added ??= new Set();
  for (const bar of toolbars) {
    if (wb.added.has(bar.id)) continue;
    wb.added.add(bar.id);
    wb.toolbars.push(bar);
  }
  const target = into ? wb.menus.find((m) => m.id === into) : wb.menus[0];
  const key = `menu:${menu.map((x) => (typeof x === 'string' ? x : x.sub?.en ?? '')).join(',')}`;
  if (target && menu.length && !wb.added.has(key)) { wb.added.add(key); target.items.push('-', ...menu); }
  return wb;
}
