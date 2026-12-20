// Tools for rigid bodies: many at once, masses from what things are made of, and the world they fall in.
import { evaluatedMesh, selectedObjects, worldMatrix } from './doc.js';
import { boundingBox, signedVolume, v3 } from './mesh.js';
import { active, choice, num } from './opprops.js';
import { RIGID_SHAPES, defaultRigidBody, defaultRigidWorld } from './physics.js';

/** What a cubic metre weighs, in kilograms. */
export const MATERIAL_DENSITIES = {
  Air: 1, Acrylic: 1400, 'Asphalt (Crushed)': 721, Bark: 240, 'Beans (Cocoa)': 593, 'Beans (Soy)': 721, 'Brick (Pressed)': 2400, 'Brick (Common)': 2000, 'Brick (Soft)': 1600, Brass: 8216,
  Bronze: 8860, 'Carbon (Solid)': 2146, Cardboard: 689, 'Cast Iron': 7150, 'Chalk (Solid)': 2499, Concrete: 2320, Charcoal: 208, Cork: 240, Copper: 8933, Garbage: 481,
  'Glass (Broken)': 1940, 'Glass (Solid)': 2190, Gold: 19282, 'Granite (Broken)': 1650, 'Granite (Solid)': 2691, Gravel: 2780, 'Ice (Crushed)': 593, 'Ice (Solid)': 919, Iron: 7874,
  Lead: 11342, 'Limestone (Broken)': 1554, 'Limestone (Solid)': 2611, 'Marble (Broken)': 1570, 'Marble (Solid)': 2563, Paper: 1201, 'Peanuts (Shelled)': 641, 'Peanuts (Not Shelled)': 272,
  Plaster: 849, Plastic: 1200, Polystyrene: 1050, Rubber: 1522, Silver: 10501, Steel: 7860, Stone: 2515, 'Stone (Crushed)': 1602, Timber: 610,
};

/** How much room a body takes, by its collision shape and the size of its object. */
export function bodyVolume(doc, obj) {
  const shape = obj.rigidBody?.shape ?? 'BOX';
  if (shape === 'COMPOUND') return doc.objects.filter((o) => o.parent === obj.id && o.rigidBody).reduce((sum, o) => sum + bodyVolume(doc, o), 0);
  const mesh = obj.type === 'MESH' ? evaluatedMesh(doc, obj) : null;
  const e = worldMatrix(doc, obj).elements;
  const scale = [0, 1, 2].map((k) => Math.hypot(e[k * 4], e[k * 4 + 1], e[k * 4 + 2]));
  const verts = (mesh?.verts.length ? mesh.verts : [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]]).map((v) => v.map((x, k) => x * scale[k]));
  const box = boundingBox(verts);
  const [x, y, z] = v3.sub(box.max, box.min);
  const wide = Math.max(x, y) / 2;
  if (shape === 'SPHERE') return (4 / 3) * Math.PI * (Math.max(x, y, z) / 2) ** 3;
  if (shape === 'CAPSULE' || shape === 'CYLINDER') return Math.PI * wide * wide * z;
  if (shape === 'CONE') return (Math.PI * wide * wide * z) / 3;
  if (shape !== 'BOX' && mesh?.faces.length) { const middle = v3.mul(verts.reduce((a, b) => v3.add(a, b), [0, 0, 0]), 1 / verts.length); const held = Math.abs(signedVolume({ ...mesh, verts: verts.map((v) => v3.sub(v, middle)) })); if (held > 1e-9) return held; }
  return x * y * z;
}

const worldOf = (doc) => { if (doc.rigidWorld === null) doc.rigidWorld = defaultRigidWorld(); };
const bodies = (ctx) => selectedObjects(ctx.doc).filter((o) => o.rigidBody);
const meshes = (ctx) => selectedObjects(ctx.doc).filter((o) => o.type === 'MESH');

export function registerRigidOps(register) {
  const op = (id, en, ko, icon, poll, props, exec) => register({ id: `rigidbody.${id}`, en, ko, icon, category: 'object', poll, props, exec });
  const inObject = (test) => (ctx) => ctx.doc.mode === 'OBJECT' && test(ctx);
  op('world_add', 'Add Rigid Body World', '강체 월드 추가', 'world', (ctx) => !ctx.doc.rigidWorld, [], (ctx) => { ctx.doc.rigidWorld = defaultRigidWorld(); });
  // The bodies stay; nothing makes them fall.
  op('world_remove', 'Remove Rigid Body World', '강체 월드 제거', 'delete', (ctx) => Boolean(ctx.doc.rigidWorld) || (ctx.doc.rigidWorld === undefined && ctx.doc.objects.some((o) => o.rigidBody)), [], (ctx) => { ctx.doc.rigidWorld = null; for (const o of ctx.doc.objects) if (o.rigidBody) delete o.cache?.transform; });
  op('objects_add', 'Add Rigid Bodies', '강체 추가', 'add', inObject((ctx) => meshes(ctx).length > 0), [choice('type', 'Rigid Body Type', '강체 종류', 'ACTIVE', ['ACTIVE', 'PASSIVE'])],
    (ctx, p) => { worldOf(ctx.doc); for (const o of meshes(ctx)) if (o.rigidBody) o.rigidBody.type = p.type; else o.rigidBody = { ...defaultRigidBody(p.type), shape: 'CONVEX_HULL' }; });
  op('objects_remove', 'Remove Rigid Bodies', '강체 제거', 'remove', inObject((ctx) => bodies(ctx).length > 0), [], (ctx) => { for (const o of bodies(ctx)) { o.rigidBody = null; delete o.cache?.transform; } });
  op('shape_change', 'Change Collision Shape', '충돌 모양 바꾸기', 'mesh', inObject((ctx) => bodies(ctx).length > 0), [choice('type', 'Rigid Body Shape', '강체 모양', 'MESH', RIGID_SHAPES)], (ctx, p) => { for (const o of bodies(ctx)) o.rigidBody.shape = p.type; });
  op('mass_calculate', 'Calculate Mass', '질량 계산', 'physics', inObject((ctx) => bodies(ctx).length > 0),
    [choice('material', 'Material Preset', '재질', 'Air', [...Object.keys(MATERIAL_DENSITIES), 'Custom']), { ...num('density', 'Density', '밀도', 1, 1.1754943508222875e-38, 1e9, 10), when: (p) => p.material === 'Custom' }],
    (ctx, p) => {
      const density = MATERIAL_DENSITIES[p.material] ?? p.density;
      for (const o of bodies(ctx)) o.rigidBody.mass = Math.max(0.001, Number((bodyVolume(ctx.doc, o) * density).toPrecision(7)));
    });
  op('object_settings_copy', 'Copy Rigid Body Settings', '강체 설정 복사', 'copy', inObject((ctx) => Boolean(active(ctx)?.rigidBody) && selectedObjects(ctx.doc).length > 1), [],
    (ctx) => { const from = active(ctx); let hit = 0; for (const o of meshes(ctx)) if (o !== from) { o.rigidBody = structuredClone(from.rigidBody); hit++; } return hit ? undefined : 'CANCELLED'; });
}
