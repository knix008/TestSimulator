// Operators of particle systems: choosing and cutting hair by its points, copying systems and the settings they share, the objects a system shows with
// how many of each, what it flies to, and the order of a boid's rules and states.
import { Matrix4, Vector3 } from 'three';
import { GEOMETRY_TYPES, activeObject, evaluatedMesh, getObject, selectedObjects, worldMatrix } from './doc.js';
import * as H from './hairselect.js';
import { bool, choice, freeName, given, int, num } from './opprops.js';
import { ownSettings, plainSystem, shareSettings } from './particleshare.js';
import { collectionTree, inCollections } from './viewlayers.js';
import { triTree } from './trimesh.js';

export const activeIndex = (obj) => Math.min(Math.max(0, obj?.activeSystem ?? 0), Math.max(0, (obj?.particles?.length ?? 0) - 1));
const indexOf = (obj, p) => (p.system == null || p.system < 0 ? activeIndex(obj) : p.system);
/** The objects of a system's collection with how many times each comes: kept ones first in their order, new ones once each at the end. */
export function refreshCounts(doc, obj, system) {
  const inside = system.instanceCollection ? collectionTree(doc, system.instanceCollection) : null;
  const there = inside ? doc.objects.filter((o) => o !== obj && GEOMETRY_TYPES.has(o.type) && inCollections(o, inside)).map((o) => o.id) : [];
  const kept = (system.instanceCounts ?? []).filter((x) => there.includes(x.object));
  system.instanceCounts = [...kept, ...there.filter((id) => !kept.some((x) => x.object === id)).map((object) => ({ object, count: 1 }))];
  system.activeInstance = Math.min(system.activeInstance ?? 0, Math.max(0, system.instanceCounts.length - 1));
}
/** Swaps an entry with its neighbour and goes with it: the new place, or −1 at the end of the list. */
const shift = (list, index, way) => { const to = index + way; if (!list[index] || !list[to]) return -1; [list[index], list[to]] = [list[to], list[index]]; return to; };
/** The list of what a system flies to: the stops of a keyed one, whom a boid knows. */
export const targetsOf = (system) => (system?.physics === 'KEYED' ? (system.keys ??= []) : system?.physics === 'BOIDS' ? (system.relations ??= []) : null);

/** `editedSystem(obj)`: the hair in hand; `changed(obj, system)`: its baked swinging no longer fits. */
export function registerParticleOps(register, { editedSystem, changed }) {
  const SYSTEM = given('system', -1);
  const obj = (ctx) => activeObject(ctx.doc);
  const editing = (ctx) => ctx.doc.mode === 'PARTICLE_EDIT' && Boolean(editedSystem(obj(ctx))?.hair);
  const any = (ctx) => (obj(ctx)?.particles?.length ?? 0) > 0;
  const onlyActions = (def, names) => choice('action', 'Action', '동작', def, names);
  const ACTIONS = ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'];

  // ── points of hair
  const select = (id, en, ko, icon, change, props = [], key) => register({ id: `particle.${id}`, en, ko, icon, key, category: 'select', undo: false, poll: editing, props, exec: (ctx, p) => (change(editedSystem(obj(ctx)), p, ctx) ? undefined : 'CANCELLED') });
  select('select_all', 'Select All', '모두 선택', 'select-all', (s, p) => H.selectAll(s, p.action), [onlyActions('TOGGLE', ACTIONS)], 'A');
  select('select_roots', 'Select Roots', '뿌리 선택', 'curve-first', (s, p) => H.selectEnds(s, p.action, false), [onlyActions('SELECT', ['SELECT', 'DESELECT', 'TOGGLE', 'INVERT'])]);
  select('select_tips', 'Select Tips', '끝 선택', 'curve-last', (s, p) => H.selectEnds(s, p.action, true), [onlyActions('SELECT', ['SELECT', 'DESELECT', 'TOGGLE', 'INVERT'])]);
  select('select_more', 'Select More', '선택 확장', 'select-more', (s) => H.selectMore(s), [], 'Ctrl+=');
  select('select_less', 'Select Less', '선택 축소', 'select-less', (s) => H.selectLess(s), [], 'Ctrl+-');
  select('select_linked', 'Select Linked', '이어진 점 선택', 'select-linked', (s) => H.selectLinked(s), [], 'Ctrl+L');
  select('select_linked_pick', 'Select Linked Pick', '커서 아래 가닥 선택', 'select-linked', (s, p, ctx) => {
    const at = p.strand >= 0 ? p.strand : ctx.app?.hairAt?.(p.location) ?? -1;
    return at >= 0 && H.selectStrand(s, at, !p.deselect);
  }, [bool('deselect', 'Deselect', '선택 해제'), { name: 'location', en: 'Location', ko: '위치', type: 'list', def: [0, 0], hidden: true }, given('strand', -1)]);
  select('select_random', 'Select Random', '무작위 선택', 'select-random', (s, p) => H.selectRandom(s, p), [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Random Seed', '무작위 시드', 0, 0), onlyActions('SELECT', ['SELECT', 'DESELECT']), choice('type', 'Type', '종류', 'HAIR', ['HAIR', 'POINTS'])]);

  const hair = (id, en, ko, icon, change, props = [], key, poll = editing) => register({ id: `particle.${id}`, en, ko, icon, key, category: 'object', poll, props, exec: (ctx, p) => { const s = editedSystem(obj(ctx)); if (!s || !change(ctx.doc, obj(ctx), s, p, ctx)) return 'CANCELLED'; changed(obj(ctx), s); return undefined; } });
  hair('hide', 'Hide Selected', '선택한 것 숨기기', 'hide', (d, o, s, p) => H.hideStrands(s, p.unselected), [bool('unselected', 'Unselected', '선택하지 않은 것')], 'H');
  hair('reveal', 'Reveal', '모두 보이기', 'show', (d, o, s, p) => H.revealStrands(s, p.select), [bool('select', 'Select', '선택', true)], 'Alt+H');
  hair('delete', 'Delete', '삭제', 'delete', (d, o, s, p) => H.deleteHair(d, o, s, p.type), [choice('type', 'Type', '종류', 'PARTICLE', ['PARTICLE', 'KEY'])]);
  hair('subdivide', 'Subdivide', '세분화', 'subdivide', (d, o, s) => H.subdivideHair(d, o, s));
  hair('remove_doubles', 'Remove Doubles', '겹친 가닥 제거', 'join', (d, o, s, p) => H.removeDoubles(d, o, s, p.threshold) > 0, [num('threshold', 'Merge Distance', '병합 거리', 0.0002, 0, 10, 0.01)]);
  hair('weight_set', 'Weight Set', '가중치 지정', 'weight', (d, o, s, p, ctx) => H.setWeights(s, p.weight < 0 ? ctx.app?.hairWeight ?? 0.5 : p.weight, p.factor), [num('factor', 'Factor', '적용 비율', 1, 0, 1, 0.05), { ...num('weight', 'Weight', '가중치', -1, -1, 1), hidden: true }], 'Shift+K');
  hair('unify_length', 'Unify Length', '길이 맞추기', 'spacing', (d, o, s) => H.unifyLengths(d, o, s));
  const shapeOf = (ctx) => { const o = getObject(ctx.doc, ctx.doc.particleEdit?.shapeObject); return o && o !== obj(ctx) && evaluatedMesh(ctx.doc, o)?.faces.length ? o : null; };
  hair('shape_cut', 'Shape Cut', '모양으로 자르기', 'crop-box', (doc, o, s, p, ctx) => {
    const shape = shapeOf(ctx);
    const mesh = evaluatedMesh(doc, shape);
    const m = new Matrix4().copy(worldMatrix(doc, o)).invert().multiply(worldMatrix(doc, shape));
    const q = new Vector3();
    return H.cutByShape(doc, o, s, triTree(mesh.verts.map((v) => q.set(v[0], v[1], v[2]).applyMatrix4(m).toArray()), mesh.faces));
  }, [], undefined, (ctx) => editing(ctx) && Boolean(shapeOf(ctx)));

  // ── on and off the skin
  const tied = (id, en, ko, icon, work) => register({ id: `particle.${id}`, en, ko, icon, category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && obj(ctx)?.type === 'MESH' && obj(ctx).particles?.some((s) => s.kind === 'HAIR'), props: [bool('all', 'All Hair', '모든 헤어'), SYSTEM],
    exec: (ctx, p) => { const o = obj(ctx); const list = p.all ? o.particles : [o.particles[indexOf(o, p)]]; let hit = 0; for (const s of list) if (s?.kind === 'HAIR' && work(ctx.doc, o, s)) { changed(o, s); hit++; } return hit ? undefined : 'CANCELLED'; } });
  tied('disconnect_hair', 'Disconnect Hair', '헤어 떼어 내기', 'seq-unlink', H.disconnectHair);
  tied('connect_hair', 'Connect Hair', '헤어 다시 붙이기', 'link', H.connectHair);

  // ── whole systems
  register({ id: 'particle.copy_particle_systems', en: 'Copy Particle Systems', ko: '파티클 시스템 복사', icon: 'duplicate', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && any(ctx) && selectedObjects(ctx.doc).some((o) => o !== obj(ctx) && o.type === 'MESH'),
    props: [choice('space', 'Space', '공간', 'OBJECT', ['OBJECT', 'WORLD']), bool('remove_target_particles', 'Remove Target Particles', '대상의 파티클 제거', true), bool('use_active', 'Use Active', '활성 시스템만'), SYSTEM],
    exec: (ctx, p) => {
      const from = obj(ctx);
      const list = p.use_active ? [from.particles[indexOf(from, p)]].filter(Boolean) : from.particles;
      for (const to of selectedObjects(ctx.doc)) {
        if (to === from || to.type !== 'MESH') continue;
        if (p.remove_target_particles) { to.particles = []; to.cache?.particles?.clear?.(); }
        for (const s of list) {
          const copy = plainSystem(s);
          copy.name = freeName((to.particles ?? []).map((x) => x.name), s.name);
          if (s.kind === 'HAIR') { const strands = H.strandsOnto(ctx.doc, from, s, to, p.space); if (strands) copy.hair = { strands }; }
          shareSettings(copy, s);
          (to.particles ??= []).push(copy);
        }
      }
      return undefined;
    } });
  register({ id: 'particle.duplicate_particle_system', en: 'Duplicate Particle System', ko: '파티클 시스템 복제', icon: 'duplicate', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && any(ctx), props: [bool('use_duplicate_settings', 'Duplicate Settings', '설정도 복제'), SYSTEM],
    exec: (ctx, p) => {
      const o = obj(ctx);
      const s = o.particles[indexOf(o, p)];
      if (!s) return 'CANCELLED';
      const copy = plainSystem(s);
      copy.name = freeName(o.particles.map((x) => x.name), s.name);
      if (!p.use_duplicate_settings) shareSettings(copy, s);
      o.particles.push(copy);
      return undefined;
    } });
  register({ id: 'particle.new', en: 'New Particle Settings', ko: '새 파티클 설정', icon: 'add', category: 'object', poll: any, props: [SYSTEM], exec: (ctx, p) => (ownSettings(ctx.doc, obj(ctx), indexOf(obj(ctx), p)) ? undefined : 'CANCELLED') });

  // ── what is shown, how many of each
  const instances = (id, en, ko, icon, change) => register({ id: `particle.dupliob_${id}`, en, ko, icon, category: 'object', poll: (ctx) => Boolean(obj(ctx)?.particles?.some((s) => s.renderAs === 'COLLECTION')), props: [SYSTEM, given('index', -1)],
    exec: (ctx, p) => {
      const s = obj(ctx).particles[indexOf(obj(ctx), p)];
      if (s?.renderAs !== 'COLLECTION') return 'CANCELLED';
      const list = s.instanceCounts ??= [];
      const at = p.index >= 0 ? p.index : s.activeInstance ?? 0;
      return change(ctx, s, list, at) === false ? 'CANCELLED' : undefined;
    } });
  instances('refresh', 'Refresh Instance Objects', '복제할 오브젝트 새로 고침', 'refresh', (ctx, s) => refreshCounts(ctx.doc, obj(ctx), s));
  instances('copy', 'Copy Instance Object', '복제할 오브젝트 항목 복사', 'duplicate', (ctx, s, list, at) => { if (!list[at]) return false; list.unshift({ ...list[at] }); s.activeInstance = 0; return true; });
  instances('remove', 'Remove Instance Object', '복제할 오브젝트 항목 제거', 'delete', (ctx, s, list, at) => { if (!list[at]) return false; list.splice(at, 1); s.activeInstance = Math.max(0, list.length - 1); return true; });
  const moved = (way) => (ctx, s, list, at) => { const to = shift(list, at, way); if (to < 0) return false; s.activeInstance = to; return true; };
  instances('move_up', 'Move Up Instance Object', '복제할 오브젝트 위로', 'up', moved(-1));
  instances('move_down', 'Move Down Instance Object', '복제할 오브젝트 아래로', 'down', moved(1));

  // ── what it flies to
  const target = (id, en, ko, icon, change) => register({ id: `particle.${id}`, en, ko, icon, category: 'object', poll: (ctx) => Boolean(obj(ctx)?.particles?.some((s) => ['KEYED', 'BOIDS'].includes(s.physics))), props: [SYSTEM, given('index', -1)],
    exec: (ctx, p) => { const s = obj(ctx).particles[indexOf(obj(ctx), p)]; const list = targetsOf(s); return list && change(s, list, p.index >= 0 ? p.index : s.activeTarget ?? 0) !== false ? undefined : 'CANCELLED'; } });
  target('new_target', 'New Particle Target', '새 파티클 목표', 'add', (s, list) => { list.push(s.physics === 'KEYED' ? '' : { object: null, system: 1, mode: 'ENEMY' }); s.activeTarget = list.length - 1; });
  target('target_remove', 'Remove Particle Target', '파티클 목표 제거', 'delete', (s, list, at) => { if (list[at] === undefined) return false; list.splice(at, 1); s.activeTarget = Math.max(0, list.length - 1); return true; });
  const goes = (way) => (s, list, at) => { if (at + way < 0 || at + way >= list.length) return false; [list[at], list[at + way]] = [list[at + way], list[at]]; s.activeTarget = at + way; return true; };
  target('target_move_up', 'Move Up Target', '목표 위로', 'up', goes(-1));
  target('target_move_down', 'Move Down Target', '목표 아래로', 'down', goes(1));

  // ── the order of a boid's mind
  const mind = (id, en, ko, icon, way, rules) => register({ id: `boid.${id}`, en, ko, icon, category: 'object', poll: (ctx) => Boolean(obj(ctx)?.particles?.some((s) => s.boids)), props: [SYSTEM, given('state', -1), given('rule', -1)],
    exec: (ctx, p) => {
      const b = obj(ctx).particles[indexOf(obj(ctx), p)]?.boids;
      if (!b) return 'CANCELLED';
      const at = p.state >= 0 ? p.state : Math.min(b.activeState ?? 0, b.states.length - 1);
      const state = b.states[at];
      const to = rules ? shift(state?.rules ?? [], p.rule >= 0 ? p.rule : state?.activeRule ?? 0, way) : shift(b.states, at, way);
      if (to < 0) return 'CANCELLED';
      if (rules) state.activeRule = to; else b.activeState = to;
      return undefined;
    } });
  mind('rule_move_up', 'Move Up Boid Rule', '보이드 규칙 위로', 'up', -1, true);
  mind('rule_move_down', 'Move Down Boid Rule', '보이드 규칙 아래로', 'down', 1, true);
  mind('state_move_up', 'Move Up Boid State', '보이드 상태 위로', 'up', -1, false);
  mind('state_move_down', 'Move Down Boid State', '보이드 상태 아래로', 'down', 1, false);
}
