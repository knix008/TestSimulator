// Vertex groups: mesh.vgroups [{ name, w: { vertex: weight }, lock }], mesh.activeGroup (an index). What the tools of the Vertex Groups menu do.
import { edgeMap } from './mesh.js';

export const groupIndexOf = (mesh) => Math.max(0, Math.min((mesh.vgroups?.length ?? 1) - 1, mesh.activeGroup ?? 0));
export const activeGroup = (mesh) => mesh.vgroups?.[groupIndexOf(mesh)] ?? null;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const everyVertex = (mesh) => mesh.verts.map((_, i) => i);

export function uniqueGroupName(mesh, name) {
  const taken = new Set((mesh.vgroups ?? []).map((g) => g.name));
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(c)) return c; }
}
export function addGroup(mesh, name = 'Group', w = {}) {
  const group = { name: uniqueGroupName(mesh, name), w };
  (mesh.vgroups ??= []).push(group);
  mesh.activeGroup = mesh.vgroups.length - 1;
  return group;
}

/** Which vertex is at a place, to within `reach`: -1 for none. */
export function vertexIndex(verts, reach) {
  const size = reach * 4;
  const key = (p) => p.map((x) => Math.round(x / size));
  const cells = new Map();
  verts.forEach((v, i) => { const k = key(v).join(); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(i); });
  return (p) => {
    const [x, y, z] = key(p);
    let [best, far] = [-1, reach * reach];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const i of cells.get(`${x + a},${y + b},${z + c}`) ?? []) {
        const v = verts[i];
        const d = (v[0] - p[0]) ** 2 + (v[1] - p[1]) ** 2 + (v[2] - p[2]) ** 2;
        if (d <= far) { far = d; best = i; }
      }
    }
    return best;
  };
}

/** The left and right of a name: 'Arm.L' and 'Arm.R', 'left_hand' and 'right_hand'. The name itself when it has no side. */
export function flipSide(name) {
  const number = /\.\d+$/.exec(name)?.[0] ?? '';
  const stem = number ? name.slice(0, -number.length) : name;
  const swap = { L: 'R', R: 'L', l: 'r', r: 'l' };
  let m = /^(.+[._\- ])([LRlr])$/.exec(stem);
  if (m) return m[1] + swap[m[2]] + number;
  m = /^([LRlr])([._\- ].+)$/.exec(stem);
  if (m) return swap[m[1]] + m[2] + number;
  const words = { left: 'right', right: 'left' };
  for (const [from, to] of Object.entries(words)) for (const [a, b] of [[from, to], [from[0].toUpperCase() + from.slice(1), to[0].toUpperCase() + to.slice(1)], [from.toUpperCase(), to.toUpperCase()]]) {
    if (stem.startsWith(a)) return b + stem.slice(a.length) + number;
    if (stem.endsWith(a)) return stem.slice(0, -a.length) + b + number;
  }
  return name;
}

/** The groups a tool works on: the active one, all, or those of an armature's bones ('BONE_DEFORM') or of the rest ('OTHER_DEFORM'). */
export function groupsFor(mesh, mode = 'ACTIVE', bones = null) {
  if (mode === 'ACTIVE') return [activeGroup(mesh)].filter(Boolean);
  const list = mesh.vgroups ?? [];
  if (mode === 'ALL' || !bones) return [...list];
  return list.filter((g) => bones.includes(g.name) === (mode === 'BONE_DEFORM' || mode === 'BONE_SELECT'));
}

const eachWeight = (groups, verts, fn) => {
  for (const g of groups) for (const i of verts) if (g.w[i] !== undefined) { const w = fn(g.w[i]); if (w === undefined) delete g.w[i]; else g.w[i] = w; }
};
export const levelsOf = (groups, verts, offset, gain) => eachWeight(groups, verts, (w) => clamp01(gain * (w + offset)));
export const quantizeGroups = (groups, verts, steps) => eachWeight(groups, verts, (w) => Math.floor(w * steps + 0.5) / steps);

export function invertGroups(groups, verts, { assign = true, remove = true } = {}) {
  for (const g of groups) for (const i of verts) {
    if (g.w[i] === undefined && !assign) continue;
    const w = 1 - (g.w[i] ?? 0);
    if (remove && w <= 0) delete g.w[i]; else g.w[i] = w;
  }
}

/** Weights at or under a limit go; `keepSingle` leaves each vertex in the last group it is in. */
export function cleanGroups(mesh, groups, verts, { limit = 0, keepSingle = false } = {}) {
  for (const i of verts) {
    let left = keepSingle ? mesh.vgroups.filter((g) => g.w[i] !== undefined).length : Infinity;
    for (const g of [...groups].reverse()) {
      if (left <= 1) break;
      if (g.w[i] !== undefined && g.w[i] <= limit) { delete g.w[i]; left--; }
    }
  }
}

/** At most so many groups for each vertex: the smallest weights go. */
export function limitGroups(groups, verts, limit) {
  let gone = 0;
  for (const i of verts) {
    const held = groups.filter((g) => g.w[i] !== undefined);
    for (; held.length > limit; gone++) {
      let least = 0;
      held.forEach((g, k) => { if (g.w[i] < held[least].w[i]) least = k; });
      delete held[least].w[i];
      held.splice(least, 1);
    }
  }
  return gone;
}

/** The largest weight becomes 1, and the rest with it. */
export function normalizeGroup(group, verts) {
  const top = verts.reduce((m, i) => Math.max(m, group.w[i] ?? 0), 0);
  if (top <= 0) return false;
  for (const i of verts) if (group.w[i] !== undefined) group.w[i] = clamp01(group.w[i] / top);
  return true;
}

/** Each vertex's weights in the groups add up to 1. Those that are locked keep theirs, and the others share the rest. */
export function normalizeAll(groups, verts, held = () => false) {
  for (const i of verts) {
    const mine = groups.filter((g) => g.w[i] !== undefined);
    const free = mine.filter((g) => !held(g));
    const kept = mine.reduce((s, g) => s + (held(g) ? g.w[i] : 0), 0);
    const sum = free.reduce((s, g) => s + g.w[i], 0);
    const room = Math.max(0, 1 - kept);
    if (sum > 0) for (const g of free) g.w[i] = clamp01((g.w[i] * room) / sum);
    else if (kept > 0) for (const g of free) g.w[i] = clamp01(room / free.length);
  }
}

/** Each weight moves toward those of its neighbours. `expand` above 0 lets less of the smaller ones in, below 0 less of the larger. */
export function smoothGroups(mesh, groups, { factor = 0.5, repeat = 1, expand = 0, selected = null } = {}) {
  const near = Array.from(mesh.verts, () => []);
  for (const e of edgeMap(mesh).values()) { near[e.a].push(e.b); near[e.b].push(e.a); }
  for (const [a, b] of mesh.loose ?? []) if (!near[a].includes(b)) { near[a].push(b); near[b].push(a); }
  const list = selected ?? everyVertex(mesh);
  const less = 1 - Math.abs(expand);
  for (const g of groups) {
    let now = Float64Array.from(mesh.verts, (_, i) => g.w[i] ?? 0);
    for (let n = 0; n < repeat; n++) {
      const next = now.slice();
      for (const i of list) {
        let [sum, total] = [0, 0];
        for (const j of near[i]) {
          const held = (expand > 0 && now[j] < now[i]) || (expand < 0 && now[j] > now[i]);
          const share = held ? less : 1;
          sum += share * (held ? now[i] + (now[j] - now[i]) * less : now[j]);
          total += share;
        }
        if (total > 0) next[i] = now[i] + (sum / total - now[i]) * factor;
      }
      now = next;
    }
    for (const i of list) g.w[i] = now[i];
    for (const i of Object.keys(g.w)) if (!(g.w[i] > 0)) delete g.w[i];
  }
}

/** The weights of each vertex go to the one across. `across`: mirrorMap. With `flip`, what is of the left goes to the right. */
export function mirrorGroups(mesh, across, { weights = true, flip = true, all = false, verts = null } = {}) {
  if (!weights && !flip) return false;
  const groups = all ? mesh.vgroups : groupsFor(mesh);
  const pairOf = (g) => (flip ? mesh.vgroups.find((x) => x.name === flipSide(g.name)) ?? g : g);
  const chosen = new Set(verts ?? everyVertex(mesh));
  const wanted = new Set(groups);
  if (flip) for (const g of groups) wanted.add(pairOf(g));
  const old = new Map([...wanted].map((g) => [g, { ...g.w }]));
  for (const g of wanted) {
    const from = old.get(pairOf(g)) ?? old.get(g);
    for (const i of chosen) {
      const j = weights ? across[i] : i;
      if (j < 0) continue;
      if (from[j] === undefined) delete g.w[i]; else g.w[i] = from[j];
    }
  }
  return true;
}

/** Puts the groups in another order, with the active one still active. */
export function orderGroups(mesh, list) {
  const active = activeGroup(mesh);
  mesh.vgroups = list;
  mesh.activeGroup = Math.max(0, list.indexOf(active));
}

/** Names changed or gone: whatever on the object goes by a group's name goes along. */
export function renameGroup(obj, from, to) {
  for (const m of obj.modifiers ?? []) for (const [key, value] of Object.entries(m)) if (value === from && /group/i.test(key)) m[key] = to;
  for (const k of obj.data.shapeKeys ?? []) if (k.group === from) k.group = to;
}

export const weightsOfVertex = (mesh, i) => (mesh.vgroups ?? []).map((g, index) => ({ group: g, index, weight: g.w[i] })).filter((x) => x.weight !== undefined);
