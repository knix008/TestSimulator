// Operators behind the quick part of the 3D view's context menu: what the properties editor does to one object, done to every selected one in one step.
import { GEOMETRY_TYPES, getObject } from './doc.js';
import { choice, given, num } from './opprops.js';

export const LIGHT_KINDS = ['POINT', 'SUN', 'SPOT', 'AREA'];
/** Objects that have material slots. */
export const holdsMaterials = (o) => Boolean(o) && (GEOMETRY_TYPES.has(o.type) || o.type === 'VOLUME' || o.type === 'GPENCIL');
const chosen = (ctx, test) => (ctx.doc.mode === 'OBJECT' ? ctx.doc.selected.map((id) => getObject(ctx.doc, id)).filter(test) : []);
const lights = (ctx) => chosen(ctx, (o) => o?.type === 'LIGHT' && o.data);

export function registerSelectionOps(register) {
  register({
    id: 'object.material_assign_selected', en: 'Use Material on Selected', ko: '선택한 것에 재질 사용', icon: 'material',
    poll: (ctx) => chosen(ctx, holdsMaterials).length > 0,
    props: [given('material', '')],
    // The active object's chosen slot gets it, the others their first; an object without slots gets one.
    exec: (ctx, p) => {
      if (!ctx.doc.materials.some((m) => m.id === p.material)) return 'CANCELLED';
      for (const o of chosen(ctx, holdsMaterials)) {
        const slot = o.id === ctx.doc.activeId ? Math.min(ctx.activeSlot ?? 0, Math.max(0, o.materials.length - 1)) : 0;
        if (o.materials.length) o.materials[slot] = p.material;
        else o.materials.push(p.material);
      }
      return undefined;
    },
  });
  register({
    id: 'object.light_type_set', en: 'Set Light Type', ko: '조명 종류 바꾸기', icon: 'light',
    poll: (ctx) => lights(ctx).length > 0,
    props: [choice('type', 'Type', '종류', 'POINT', LIGHT_KINDS)],
    exec: (ctx, p) => {
      const all = lights(ctx);
      if (all.every((o) => o.data.kind === p.type)) return 'CANCELLED';
      for (const o of all) o.data.kind = p.type;
      return undefined;
    },
  });
  register({
    id: 'object.light_power_scale', en: 'Scale Light Power', ko: '조명 세기 배율', icon: 'bulb',
    poll: (ctx) => lights(ctx).length > 0,
    props: [num('factor', 'Factor', '배율', 2, 0, 100)],
    exec: (ctx, p) => {
      if (!(p.factor >= 0)) return 'CANCELLED';
      for (const o of lights(ctx)) o.data.energy = (o.data.energy ?? 0) * p.factor;
      return undefined;
    },
  });
}
