// The operators of the Node Editor. Each works on the tree the editor shows, or a script names with `tree`; what needs a pointer is handed to the
// editor's tools (ctx.nodeSpace.tool) when the operator is called without places.
import { given } from './opprops.js';
import { syncZones } from './nodes.js';
import { registerAddOps } from './treeadd.js';
import { dressReroutes, registerEditOps } from './treeedit.js';
import { registerGroupOps } from './treegroups.js';
import { nodeAt, registerSelectOps } from './treeselect.js';
import { pick, pickedNodes, setActive, settleGroups, spaceOf } from './treespace.js';

/** Hands a tool to the editor: 'RUNNING_MODAL', or false without one. */
const tool = (ctx, name, p = {}) => (ctx.nodeSpace?.tool?.(name, p) ? 'RUNNING_MODAL' : false);

/** Where new nodes go: where a script says, where the pointer is, or the middle of what is seen. */
const at = {
  props: [given('x', null, 'number'), given('y', null, 'number'), given('use_transform', false)],
  under: (ctx, s, location) => { const q = location ? { x: location[0], y: location[1] } : ctx.nodeSpace?.pointer?.(); return q ? nodeAt(ctx, s.graph, q) : null; },
  put(ctx, s, p, make) {
    const place = p.x !== null ? { x: p.x, y: p.y ?? 0 } : ctx.nodeSpace?.pointer?.() ?? { x: 0, y: 0 };
    const made = [make(place)].flat().filter(Boolean);
    if (!made.length) return false;
    pick(ctx.doc, s.graph, made);
    setActive(ctx.doc, made.at(-1));
    if (p.use_transform) tool(ctx, 'grab', { attach: true, insert: true, removeOnCancel: true, copied: true });
    return true;
  },
};

export function registerNodeOps(register) {
  /** `picked`: needs a selection. `anywhere`: needs no tree. */
  const op = (id, en, ko, icon, props, exec, { poll, picked, anywhere, ...more } = {}) => register({
    id: `node.${id}`, en, ko, icon, props: [...props, given('tree')], ...more,
    poll: (ctx) => { if (poll && !poll(ctx)) return false; const s = spaceOf(ctx); return anywhere || (Boolean(s) && (!picked || pickedNodes(ctx.doc, s.graph).length > 0)); },
    exec: (ctx, p) => {
      const s = spaceOf(ctx, p);
      if (!s && !anywhere) return 'CANCELLED';
      const result = exec(s, p, ctx);
      if (result === false || result == null) return 'CANCELLED';
      if (s && more.undo !== false) { dressReroutes(s.graph); if (s.kind === 'GEOMETRY') syncZones(s.graph); settleGroups(s); }
      return result === 'RUNNING_MODAL' ? result : undefined;
    },
  });
  const kit = { op, register, tool, at };
  registerSelectOps(kit);
  registerEditOps(kit);
  registerGroupOps(kit);
  registerAddOps(kit);
}
