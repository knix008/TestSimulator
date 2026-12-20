// Quick effects: an explosion, smoke, a liquid or fur with everything it needs set up in one go. And random hair and points to try things on.
import { Vector3 } from 'three';
import { addObject, defaultMaterial, evaluatedMesh, selectOnly, selectedObjects, worldMatrix } from './doc.js';
import { cubeMesh, v3 } from './mesh.js';
import { createModifier } from './modifiers.js';
import { addLink, createNode, defaultGeometryGraph } from './nodes.js';
import { ROOT, randomHair, randomPoints, uvNameOf } from './hairsurface.js';
import { active, bool, choice, freeName, hasSelected, inObject, int, meshActive, num, vec } from './opprops.js';
import { defaultParticles, rng } from './physics.js';
import { defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow } from './simulation.js';

const meshes = (ctx) => selectedObjects(ctx.doc).filter((o) => o.type === 'MESH' && o.data.faces.length);

/** A material made of nodes: `build(graph, output, put)` adds and joins them. */
function nodeMaterial(doc, name, build) {
  const mat = { ...defaultMaterial(freeName(doc.materials.map((m) => m.name), name)), useNodes: true };
  const out = createNode('OUTPUT_MATERIAL', 860, 80);
  const graph = { kind: 'SHADER', nodes: [out], links: [] };
  const put = (type, x, y, values = {}) => { const node = createNode(type, x, y, values); graph.nodes.push(node); return node; };
  build(graph, out, put);
  mat.nodes = graph;
  doc.materials.push(mat);
  return mat;
}
/** Seen at first and gone at the end of a particle's life, or the other way round in a blend of two things. */
const fadeMaterial = (doc, uv, stops) => nodeMaterial(doc, 'Explode Fade', (graph, out, put) => {
  const [map, split, ramp] = [put('UV_MAP', 0, 80, { uv_map: uv }), put('SEPARATE_XYZ', 180, 80), put('COLOR_RAMP', 360, 80, { stops })];
  const [skin, clear, mix] = [put('BSDF_PRINCIPLED', 360, 300), put('TRANSPARENT', 360, 560), put('MIX_SHADER', 660, 80)];
  addLink(graph, map.id, 'UV', split.id, 'Vector');
  addLink(graph, split.id, 'X', ramp.id, 'Fac');
  addLink(graph, ramp.id, 'Alpha', mix.id, 'Fac');
  addLink(graph, skin.id, 'BSDF', mix.id, 'Shader 1');
  addLink(graph, clear.id, 'BSDF', mix.id, 'Shader 2');
  addLink(graph, mix.id, 'Shader', out.id, 'Surface');
});
const smokeMaterial = (doc, fire) => nodeMaterial(doc, 'Smoke Domain Material', (graph, out, put) => { const v = put('VOLUME_PRINCIPLED', 480, 80, { Density: 5, ...(fire ? { 'Blackbody Intensity': 1 } : {}) }); addLink(graph, v.id, 'Volume', out.id, 'Volume'); });
const liquidMaterial = (doc) => nodeMaterial(doc, 'Liquid Domain Material', (graph, out, put) => {
  const [glass, inside] = [put('BSDF_GLASS', 480, 80, { IOR: 1.33 }), put('VOLUME_ABSORPTION', 480, 340, { Color: [0.8, 0.9, 1] })];
  addLink(graph, glass.id, 'BSDF', out.id, 'Surface');
  addLink(graph, inside.id, 'Volume', out.id, 'Volume');
});
const wear = (o, mat) => { const at = (o.materials ??= []).findIndex((m) => m == null); if (at >= 0) o.materials[at] = mat.id; else o.materials.push(mat.id); };

/** A box round some objects to simulate in: one unit of room at each side, and one more above smoke or below a liquid. */
function domainRound(ctx, objects, name, up) {
  const { doc } = ctx;
  const p = new Vector3();
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const o of objects) {
    const m = worldMatrix(doc, o);
    for (const v of evaluatedMesh(doc, o)?.verts ?? []) p.set(v[0], v[1], v[2]).applyMatrix4(m).toArray().forEach((x, k) => { lo[k] = Math.min(lo[k], x); hi[k] = Math.max(hi[k], x); });
  }
  return addObject(doc, { type: 'MESH', name, data: cubeMesh(2), location: lo.map((x, k) => (x + hi[k]) / 2 + (k === 2 ? up : 0)), scale: lo.map((x, k) => (hi[k] - x) / 2 + (k === 2 ? 2 : 1)) });
}

/** Ties hair to the mesh it grows on, so that it goes along when that bends. */
function growOn(o, hair) {
  const graph = defaultGeometryGraph();
  const [input, output] = graph.nodes;
  const node = createNode('DEFORM_CURVES_ON_SURFACE', 280, 80);
  graph.nodes.push(node);
  graph.links = [];
  addLink(graph, input.id, 'Geometry', node.id, 'Curves');
  addLink(graph, node.id, 'Curves', output.id, 'Geometry');
  Object.assign(hair.data, { surface: o.id, surfaceUVMap: uvNameOf(o.data) });
  hair.modifiers.push({ ...createModifier('NODES', 'Surface Deform'), graph });
  o.addRestPosition = true;
  return hair;
}

/** Hair on a mesh: how many strands a square unit gets, as many as the reference's own setup leaves there. */
const FUR = { LOW: 92, MEDIUM: 827, HIGH: 8163 };

export function registerQuickOps(register) {
  const op = (id, en, ko, icon, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, icon, poll: (ctx) => hasSelected(ctx) && meshes(ctx).length > 0, props, exec, ...more });
  const showFlows = bool('show_flows', 'Show Flow Objects', '흐름 오브젝트 그대로 보기');
  op('quick_explode', 'Quick Explode', '빠른 폭발', 'mod-explode', [
    choice('style', 'Explode Style', '폭발 방식', 'EXPLODE', ['EXPLODE', 'BLEND']), int('amount', 'Number of Pieces', '조각 수', 100, 2, 10000), int('frame_duration', 'Duration', '길이', 50, 1, 300000),
    int('frame_start', 'Start Frame', '시작 프레임', 1, 1, 300000), int('frame_end', 'End Frame', '끝 프레임', 10, 1, 300000), num('velocity', 'Outwards Velocity', '바깥 속도', 1, 0, 300000), bool('fade', 'Fade', '흐려지기', true),
  ], (ctx, p) => {
    const objects = meshes(ctx);
    const blend = p.style === 'BLEND';
    if (blend && objects.length !== 2) return 'CANCELLED';
    const first = objects.includes(active(ctx)) ? active(ctx) : objects[0];
    for (const o of objects) {
      // In a blend the pieces of the first fly to the second and are gone there, and those of the second come from the first.
      const comes = blend && o === first;
      const held = (o.particles ??= []);
      held.push({
        ...defaultParticles(), name: freeName(held.map((s) => s.name), 'ParticleSystem'), count: p.amount, frameStart: p.frame_start, frameEnd: Math.max(p.frame_start, p.frame_end - p.frame_duration), lifetime: p.frame_duration,
        renderAs: 'NONE', velocity: comes ? -p.velocity : p.velocity, randomVelocity: blend ? 0 : 0.5, ...(blend ? { physics: 'KEYED', keys: [objects.find((x) => x !== o).id] } : {}),
      });
      const mod = { ...createModifier('EXPLODE', freeName(o.modifiers.map((m) => m.name), 'Explode')), showUnborn: !comes, showDead: comes };
      o.modifiers.push(mod);
      if (!p.fade) continue;
      mod.particleUv = 'Explode fade';
      wear(o, fadeMaterial(ctx.doc, mod.particleUv, blend ? [{ pos: 0.333, color: [0, 0, 0], alpha: comes ? 1 : 0 }, { pos: 0.666, color: [1, 1, 1], alpha: comes ? 0 : 1 }] : [{ pos: 0, color: [0, 0, 0], alpha: 0 }, { pos: 1, color: [1, 1, 1], alpha: 1 }]));
    }
    return undefined;
  });
  op('quick_smoke', 'Quick Smoke', '빠른 연기', 'physics', [choice('style', 'Smoke Style', '연기 방식', 'SMOKE', ['SMOKE', 'FIRE', 'BOTH']), showFlows], (ctx, p) => {
    const list = meshes(ctx);
    for (const o of list) { o.smokeFlow = { ...defaultSmokeFlow(), kind: p.style }; o.smoke = null; if (!p.show_flows) o.displayType = 'WIRE'; }
    const domain = domainRound(ctx, list, 'Smoke Domain', 1);
    Object.assign(domain, { displayType: 'WIRE', smoke: defaultSmokeDomain(), materials: [smokeMaterial(ctx.doc, p.style !== 'SMOKE').id] });
    selectOnly(ctx.doc, domain);
  });
  op('quick_liquid', 'Quick Liquid', '빠른 액체', 'physics', [showFlows], (ctx, p) => {
    const list = meshes(ctx);
    for (const o of list) { o.fluidFlow = defaultLiquidFlow(); o.fluid = null; if (!p.show_flows) o.displayType = 'WIRE'; }
    const domain = domainRound(ctx, list, 'Liquid Domain', -1);
    Object.assign(domain, { displayType: 'SOLID', fluid: { ...defaultLiquidDomain(), res: 32 }, materials: [liquidMaterial(ctx.doc).id] });
    domain.data.smooth = true;
    selectOnly(ctx.doc, domain);
  });
  op('quick_fur', 'Quick Fur', '빠른 털', 'particles', [
    choice('density', 'Density', '빽빽함', 'MEDIUM', ['LOW', 'MEDIUM', 'HIGH']), num('length', 'Length', '길이', 0.1, 0.001, 100, 0.01), num('radius', 'Hair Radius', '털 굵기', 0.001, 0, 10, 0.001),
    bool('use_noise', 'Noise', '구불거림', true), bool('use_frizz', 'Frizz', '곱슬거림', true),
  ], (ctx, p) => {
    const { doc } = ctx;
    const fur = nodeMaterial(doc, 'Fur Material', (graph, out, put) => { const hair = put('BSDF_HAIR_PRINCIPLED', 560, 80); addLink(graph, hair.id, 'BSDF', out.id, 'Surface'); });
    const made = [];
    for (const o of meshes(ctx)) {
      const data = strandsOn(evaluatedMesh(doc, o), { density: FUR[p.density], length: p.length, radius: p.radius, noise: p.use_noise ? 0.01 : 0, frizz: p.use_frizz ? 0.01 : 0, seed: made.length + 1 });
      if (data.sizes.length) made.push(growOn(o, addObject(doc, { type: 'CURVES', name: 'Curves', collection: o.collection, parent: o.id, materials: [fur.id], data })));
    }
    if (!made.length) return 'CANCELLED';
    doc.selected = made.map((o) => o.id);
    doc.activeId = made[0].id;
    return undefined;
  });

  const place = [vec('location', 'Location', '위치', null), vec('rotation', 'Rotation', '회전', null), vec('scale', 'Scale', '크기', null)].map((x) => ({ ...x, hidden: true }));
  const put = (ctx, p, init) => selectOnly(ctx.doc, addObject(ctx.doc, { location: p.location ?? [...ctx.doc.cursor], ...(p.rotation ? { rotation: p.rotation } : {}), ...(p.scale?.some(Boolean) ? { scale: p.scale } : {}), ...init }));
  op('curves_empty_hair_add', 'Empty Hair', '빈 헤어', 'curve', place, (ctx) => {
    const o = active(ctx);
    selectOnly(ctx.doc, growOn(o, addObject(ctx.doc, { type: 'CURVES', name: 'Curves', collection: o.collection, parent: o.id, data: emptyCurves() })));
  }, { poll: (ctx) => inObject(ctx) && meshActive(ctx), category: 'add' });
  op('curves_random_add', 'Random', '무작위 헤어', 'curve', place, (ctx, p) => { put(ctx, p, { type: 'CURVES', name: 'Curves', data: randomHair(rng(1)) }); }, { poll: inObject, category: 'add' });
  op('pointcloud_random_add', 'Point Cloud', '포인트 클라우드', 'particles', place, (ctx, p) => { put(ctx, p, { type: 'POINTCLOUD', name: 'PointCloud', data: randomPoints(rng(1)) }); }, { poll: inObject, category: 'add' });
}

const points = (position, radius) => ({ position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: position }, radius: { domain: 'POINT', type: 'FLOAT', values: radius } });
export const emptyCurves = () => ({ sizes: [], attributes: points([], []) });
export const emptyPoints = () => ({ attributes: points([], []) });

const POINTS = 8;
/** Strands standing on a mesh, evenly by area, each with its bend: `noise` is one slow curl for each strand, `frizz` a jitter of every point. */
export function strandsOn(mesh, { density, length, radius, noise = 0, frizz = 0, seed = 1 }) {
  const random = rng(seed * 101 + 7);
  const [position, radii, sizes, roots] = [[], [], [], []];
  for (const [f, face] of (mesh?.faces ?? []).entries()) for (let t = 1; t + 1 < face.length; t++) {
    const uv = mesh.uvs?.[f];
    const [a, b, c] = [mesh.verts[face[0]], mesh.verts[face[t]], mesh.verts[face[t + 1]]];
    const cross = v3.cross(v3.sub(b, a), v3.sub(c, a));
    const size = v3.len(cross) / 2;
    if (!(size > 1e-12)) continue;
    const up = v3.mul(cross, 1 / (2 * size));
    const want = size * density;
    const count = Math.floor(want) + (random() < want % 1 ? 1 : 0);
    const side = v3.norm(v3.cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const across = v3.cross(up, side);
    for (let i = 0; i < count; i++) {
      let [u, v] = [random(), random()];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const root = v3.add(a, v3.add(v3.mul(v3.sub(b, a), u), v3.mul(v3.sub(c, a), v)));
      const [turn, phase] = [random() * 2 * Math.PI, random() * 2 * Math.PI];
      for (let k = 0; k < POINTS; k++) {
        const s = k / (POINTS - 1);
        const [w, f1, f2] = [noise * Math.sin(s * 3 + phase) * s, (random() - 0.5) * frizz * s, (random() - 0.5) * frizz * s];
        position.push(v3.add(root, v3.add(v3.mul(up, length * s), v3.add(v3.mul(side, w * Math.cos(turn) + f1), v3.mul(across, w * Math.sin(turn) + f2)))));
        radii.push(radius * (1 - s));
      }
      sizes.push(POINTS);
      if (uv) roots.push([0, 1].map((k) => uv[0][k] + (uv[t][k] - uv[0][k]) * u + (uv[t + 1][k] - uv[0][k]) * v));
    }
  }
  return { sizes, attributes: { ...points(position, radii), ...(roots.length === sizes.length ? { [ROOT]: { domain: 'CURVE', type: 'FLOAT2', values: roots } } : {}) } };
}
