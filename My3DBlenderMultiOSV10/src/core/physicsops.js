// The operators of simulations that are more than a switch: baking everything in the order things depend on each other, boid brains, hair
// shaped by hand, and what liquids give to the rest of the scene.
import { Matrix4, Vector3 } from 'three';
import { BOID_RELATIONS, BOID_RULES, defaultBoidRule, defaultBoidState, defaultBoids } from './boids.js';
import { activeObject, addObject, evaluatedMesh, selectOnly, setFrame, worldMatrix } from './doc.js';
import { HAIR_BRUSHES, defaultHairBrush, hairDab, makeEditable, mirrorHair, rekeyHair } from './hairedit.js';
import { createMesh, v3 } from './mesh.js';
import { bakeCloth, bakeParticles, bakeRigidBodies, bakeSoftBody, defaultParticles, particlesAt } from './physics.js';
import { FLUID_PARTICLES, bakeDynamicPaint, bakeLiquid, bakeSmoke, defaultFluidGuide, domainCloud, simBaked, worldVerts } from './simulation.js';
import { canvasSurfaces } from './dynpaint.js';
import { bakeParts, domainRange } from './fluidparts.js';
import { activeCacheOf, allCached, cacheRange, noteBaked } from './pointcaches.js';
import { registerSimOps } from './simops.js';
import { registerParticleOps } from './particleops.js';
import { registerRigidOps } from './rigidops.js';
import { triTree } from './trimesh.js';

/** Domains in the order they have to be baked: one that guides another, or whose air moves it, before it. */
function inOrder(doc, domains) {
  const needs = (o) => [...(o.smoke?.guiding || o.fluid?.guiding ? [(o.smoke ?? o.fluid).guideSource === 'DOMAIN' ? (o.smoke ?? o.fluid).guideParent : null] : []), ...doc.objects.filter((f) => f.field?.kind === 'FLUIDFLOW' && f.field.source && f.field.source !== o.id).map((f) => f.field.source)];
  const out = [];
  const asked = new Set();
  const visit = (o) => { if (asked.has(o)) return; asked.add(o); for (const id of needs(o)) { const d = domains.find((x) => x.id === id); if (d) visit(d); } out.push(o); };
  domains.forEach(visit);
  return out;
}

/** Every simulation of the scene, from frameStart to frameEnd: first what moves by itself, then what it pushes, then what is painted by it. */
export function bakeEverything(doc, { bake = true } = {}) {
  const frame = doc.frame;
  // A simulation with caches of its own keeps to the frames of the one in use, and one that is baked stays as it is until it is freed.
  const own = new Map(allCached(doc).map((e) => [e.kind === 'RIGID_BODY' ? 'RIGID' : e.kind === 'PARTICLES' ? e.holder : e.kind === 'DYNAMIC_PAINT' ? e.holder : `${e.obj.id}`, e]));
  const each = (key, run) => {
    const entry = own.get(key);
    if (entry && activeCacheOf(entry)?.baked) return;
    const range = entry ? cacheRange(doc, entry) : { start: doc.frameStart, end: doc.frameEnd };
    if (!bake) range.end = Math.max(range.start, Math.min(range.end, Math.round(frame)));
    setFrame(doc, range.start);
    run(range);
    if (entry && activeCacheOf(entry)) { noteBaked(entry); if (!bake) activeCacheOf(entry).baked = false; }
  };
  each('RIGID', (range) => bakeRigidBodies(doc, range));
  for (const o of doc.objects) if (o.cloth) each(o.id, (range) => bakeCloth(doc, o, range)); else if (o.softBody) each(o.id, (range) => bakeSoftBody(doc, o, range));
  setFrame(doc, doc.frameStart);
  const domains = inOrder(doc, doc.objects.filter((o) => o.smoke || o.fluid));
  const bakeDomain = (o) => { if ((o.smoke ?? o.fluid).cacheType) { bakeParts(doc, o); return; } const range = { ...domainRange(doc, o) }; if (!bake) range.end = Math.max(range.start, Math.min(range.end, Math.round(frame))); if (o.smoke) bakeSmoke(doc, o, range); if (o.fluid) bakeLiquid(doc, o, range); };
  domains.forEach(bakeDomain);
  const done = new Set();
  for (const o of doc.objects) for (const system of o.particles ?? []) if (system.kind !== 'HAIR' || system.hairDynamics) each(system, (range) => bakeParticles(doc, o, system, { setFrame, done, ...range }));
  for (const o of doc.objects) canvasSurfaces(o).forEach((s, surface) => { if (!s.off) each(s, (range) => bakeDynamicPaint(doc, o, { surface, ...range })); });
  setFrame(doc, frame);
}

const int = (name, en, ko, def, min, max) => ({ name, en, ko, type: 'int', def, min, max, step: 1 });
const num = (name, en, ko, def, min, max, step = 0.05) => ({ name, en, ko, type: 'number', def, min, max, step });
const bool = (name, en, ko, def = false) => ({ name, en, ko, type: 'bool', def });
const choice = (name, en, ko, def, options) => ({ name, en, ko, type: 'enum', def, options });
const vec = (name, en, ko) => ({ name, en, ko, type: 'vec3', def: [0, 0, 0], step: 0.1 });
const SYSTEM = int('system', 'Particle System', '파티클 시스템', 0, 0);
const STATE = int('state', 'State', '상태', 0, 0);
const RULE = int('rule', 'Rule', '규칙', 0, 0);

export const systemOf = (ctx, p = {}) => activeObject(ctx.doc)?.particles?.[p.system ?? 0] ?? null;
/** The hair that Particle Edit works on: the object's chosen hair system. */
export const editedSystem = (obj) => { const all = (obj?.particles ?? []).filter((s) => s.kind === 'HAIR'); return all.find((s) => s.editing) ?? all[0] ?? null; };
/** Changed hair swings anew only when it is baked again. */
/** Hair was shaped anew: its baked swinging no longer fits. */
export const hairChanged = (obj, system) => { obj.cache?.particles?.delete?.(system); const cache = system.caches?.[system.activeCache ?? 0]; if (cache && !cache.baked) cache.data = null; };

export function registerPhysicsOps(register) {
  const hasSystem = (ctx) => (activeObject(ctx.doc)?.particles?.length ?? 0) > 0;
  const hasBoids = (ctx) => Boolean(activeObject(ctx.doc)?.particles?.some((s) => s.boids));
  const brain = (id, en, ko, props, change) => register({ id, en, ko, poll: hasBoids, props: [SYSTEM, ...props], exec: (ctx, p) => { const b = systemOf(ctx, p)?.boids; return b && change(b, p, systemOf(ctx, p), ctx) !== false ? undefined : 'CANCELLED'; } });

  register({ id: 'boid.rules_toggle', en: 'Boid Rules', ko: '보이드 규칙', poll: hasSystem, props: [SYSTEM], exec: (ctx, p) => { const s = systemOf(ctx, p); if (!s || s.kind === 'HAIR') return 'CANCELLED'; s.boids = s.boids ? null : defaultBoids(); if (s.boids) s.physics = 'BOIDS'; s.relations ??= []; return undefined; } });
  brain('boid.rule_add', 'Add Boid Rule', '보이드 규칙 추가', [STATE, choice('type', 'Type', '종류', 'GOAL', Object.keys(BOID_RULES))], (b, p) => { const state = b.states[p.state]; if (!state) return false; state.rules.push(defaultBoidRule(p.type)); return true; });
  brain('boid.rule_del', 'Remove Boid Rule', '보이드 규칙 제거', [STATE, RULE], (b, p) => (b.states[p.state]?.rules.splice(p.rule, 1).length ?? 0) > 0);
  brain('boid.rule_move', 'Move Boid Rule', '보이드 규칙 이동', [STATE, RULE, int('to', 'To', '위치', 0, 0)], (b, p) => { const r = b.states[p.state]?.rules; if (!r?.[p.rule] || p.to < 0 || p.to >= r.length || p.to === p.rule) return false; r.splice(p.to, 0, ...r.splice(p.rule, 1)); return true; });
  brain('boid.state_add', 'Add Boid State', '보이드 상태 추가', [], (b) => { const state = defaultBoidState(`State ${b.states.length + 1}`); state.when = 'NEAR_ENEMY'; state.value = 5; b.states.push(state); });
  brain('boid.state_del', 'Remove Boid State', '보이드 상태 제거', [STATE], (b, p) => b.states.length > 1 && b.states.splice(p.state, 1).length > 0);
  brain('boid.state_move', 'Move Boid State', '보이드 상태 이동', [STATE, int('to', 'To', '위치', 0, 0)], (b, p) => { if (!b.states[p.state] || p.to < 0 || p.to >= b.states.length || p.to === p.state) return false; b.states.splice(p.to, 0, ...b.states.splice(p.state, 1)); return true; });
  brain('boid.relation_add', 'Add Boid Relation', '보이드 관계 추가', [choice('mode', 'Relation', '관계', 'ENEMY', BOID_RELATIONS)], (b, p, s) => { (s.relations ??= []).push({ object: null, system: 1, mode: p.mode }); });
  brain('boid.relation_del', 'Remove Boid Relation', '보이드 관계 제거', [int('index', 'Index', '순서', 0, 0)], (b, p, s) => (s.relations ?? []).splice(p.index, 1).length > 0);

  // ── hair by hand
  const hasHair = (ctx) => activeObject(ctx.doc)?.type === 'MESH' && Boolean(editedSystem(activeObject(ctx.doc)));
  const hasEdit = (ctx) => hasHair(ctx) && activeObject(ctx.doc).particles.some((s) => s.hair);
  const onHair = (change) => (ctx, p) => { const obj = activeObject(ctx.doc); const s = p.system == null || p.system < 0 ? editedSystem(obj) : obj.particles[p.system]; if (!s || s.kind !== 'HAIR') return 'CANCELLED'; if (change(ctx, obj, s, p) === false) return 'CANCELLED'; hairChanged(obj, s); return undefined; };
  const WHICH = { ...int('system', 'Particle System', '파티클 시스템', -1, -1), hidden: true };
  register({ id: 'particle.particle_edit_toggle', en: 'Particle Edit Mode', ko: '파티클 편집 모드', icon: 'particles', poll: hasHair, props: [WHICH],
    exec: (ctx, p) => {
      const obj = activeObject(ctx.doc);
      if (ctx.doc.mode === 'PARTICLE_EDIT' && (p.system < 0 || obj.particles[p.system] === editedSystem(obj))) { ctx.doc.mode = 'OBJECT'; return undefined; }
      if (p.system >= 0) { if (obj.particles[p.system]?.kind !== 'HAIR') return 'CANCELLED'; for (const s of obj.particles) delete s.editing; obj.particles[p.system].editing = true; }
      return enterHairEdit(ctx.doc, obj) ? undefined : 'CANCELLED';
    } });
  register({ id: 'particle.brush_edit', en: 'Brush Hair', ko: '헤어 브러시', poll: hasHair,
    props: [WHICH, choice('tool', 'Brush', '브러시', 'COMB', Object.keys(HAIR_BRUSHES)), vec('center', 'Center', '중심'), num('radius', 'Radius', '반지름', 0.5, 0.0001), vec('delta', 'Motion', '움직임'), num('strength', 'Strength', '세기', 0.5, 0, 1), bool('invert', 'Invert', '반대로'), int('count', 'Count', '개수', 5, 1, 1000), num('addLength', 'Added Length', '추가 길이', 0, 0), bool('interpolate', 'Interpolate', '보간', true), num('weight', 'Weight', '가중치', 1, 0, 1), bool('mirrorX', 'Mirror X', 'X 대칭'), bool('keepLengths', 'Keep Lengths', '길이 유지', true), bool('keepRoots', 'Keep Roots', '뿌리 유지', true), bool('deflect', 'Deflect Emitter', '표면 밖으로', true), num('deflectDistance', 'Distance', '거리', 0.02, 0)],
    // A ball of a brush in the scene; in the view the same brushes work through a circle on the screen.
    exec: onHair((ctx, obj, s, p) => {
      makeEditable(ctx.doc, obj, s);
      const m = worldMatrix(ctx.doc, obj);
      const q = new Vector3();
      const inverse = new Matrix4().copy(m).invert();
      const local = (v) => { q.set(v[0], v[1], v[2]).applyMatrix4(inverse); return [q.x, q.y, q.z]; };
      const near = (v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return Math.hypot(q.x - p.center[0], q.y - p.center[1], q.z - p.center[2]) / Math.max(1e-9, p.radius); };
      const middle = local(p.center);
      const { system, center, radius, ...options } = p;
      const hit = p.tool === 'ADD' ? triTree(obj.data.verts, obj.data.faces)?.closest(middle) : null;
      return hairDab(ctx.doc, obj, s, { ...options, near, delta: v3.sub(local(v3.add(p.center, p.delta)), middle), hit, reach: radius / Math.cbrt(Math.abs(m.determinant()) || 1) }) > 0;
    }) });
  register({ id: 'particle.edited_clear', en: 'Delete Hair Edit', ko: '헤어 편집 지우기', poll: hasEdit, props: [WHICH], exec: onHair((ctx, obj, s) => { if (!s.hair) return false; s.hair = null; if (ctx.doc.mode === 'PARTICLE_EDIT') ctx.doc.mode = 'OBJECT'; return true; }) });
  register({ id: 'particle.rekey', en: 'Rekey Hair', ko: '헤어 점 다시 나누기', poll: hasEdit, props: [WHICH, int('keys', 'Points', '점 개수', 5, 2, 100)], exec: onHair((ctx, obj, s, p) => { if (!s.hair) return false; rekeyHair(ctx.doc, obj, s, p.keys); return true; }) });
  register({ id: 'particle.mirror', en: 'Mirror Hair', ko: '헤어 대칭 복사', poll: hasEdit, props: [WHICH, choice('from', 'Copy from', '원본 쪽', 'POSITIVE', ['POSITIVE', 'NEGATIVE'])], exec: onHair((ctx, obj, s, p) => { if (!s.hair) return false; mirrorHair(ctx.doc, obj, s, p.from === 'POSITIVE' ? 1 : -1); return true; }) });

  registerRigidOps(register);
  registerSimOps(register);
  registerParticleOps(register, { editedSystem, changed: hairChanged });

  // ── liquids
  const isDomain = (ctx) => Boolean(activeObject(ctx.doc)?.fluid);
  register({ id: 'object.fluid_guide_toggle', en: 'Fluid Guide', ko: '유체 가이드', poll: (ctx) => activeObject(ctx.doc)?.type === 'MESH', exec: (ctx) => { const o = activeObject(ctx.doc); o.fluidGuide = o.fluidGuide ? null : defaultFluidGuide(); } });
  register({ id: 'object.fluid_particles_add', en: 'Add Fluid Particle System', ko: '유체 파티클 시스템 추가', icon: 'particles', poll: isDomain, props: [choice('type', 'Type', '종류', 'LIQUID', FLUID_PARTICLES)],
    exec: (ctx, p) => { const o = activeObject(ctx.doc); (o.particles ??= []).push({ ...defaultParticles(), name: { LIQUID: 'Liquid', SPRAY: 'Spray', FOAM: 'Foam', BUBBLE: 'Bubbles', ALL: 'All Fluid' }[p.type], fluidSource: p.type, size: 0.02 }); } });
  register({ id: 'object.particles_to_mesh', en: 'Make Mesh from Particles', ko: '파티클로 메시 만들기', poll: (ctx) => hasSystem(ctx) || (isDomain(ctx) && simBaked(activeObject(ctx.doc))), props: [int('system', 'Particle System', '파티클 시스템', 0, 0), choice('type', 'Fluid Particles', '유체 입자', 'LIQUID', FLUID_PARTICLES)],
    // Every particle of this frame a vertex; hair as lines. A baked liquid without a system gives its own.
    exec: (ctx, p) => {
      const doc = ctx.doc;
      const o = activeObject(doc);
      const system = o.particles?.[p.system];
      const list = system ? particlesAt(doc, o, system) : domainCloud(o, p.type, doc.frame).points;
      if (!list.length) return 'CANCELLED';
      const hair = system?.kind === 'HAIR';
      const mesh = createMesh((hair ? list.flat() : list).map((v) => [v[0], v[1], v[2]]), []);
      if (hair) { let base = 0; mesh.loose = list.flatMap((s) => { const at = base; base += s.length; return s.slice(1).map((_, i) => [at + i, at + i + 1]); }); }
      selectOnly(doc, addObject(doc, { type: 'MESH', name: `${o.name} Particles`, data: mesh }));
      doc.mode = 'OBJECT';
      return undefined;
    } });
}

/** Into Particle Edit: the hair becomes strands that can be shaped. False when the object has none. */
export function enterHairEdit(doc, obj) {
  const system = editedSystem(obj);
  if (!system || obj.type !== 'MESH') return false;
  if (!system.hair && !makeEditable(doc, obj, system)) return false;
  doc.mode = 'PARTICLE_EDIT';
  doc.selected = [obj.id];
  return true;
}

/** An object's surface in world space as a tree, to ask what stands before a strand. */
export const worldTree = (doc, obj) => triTree(worldVerts(doc, obj), evaluatedMesh(doc, obj).faces);
export { defaultHairBrush };
