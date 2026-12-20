// Boid brains: ordered rules that say where each wants to go, states that swap the rules, and legs and wings that get it there.
//
// A crowd is one list of boids from every system that has to do with the others (hunters and the hunted move together). Nothing here
// knows the document: the surroundings come in as `env`.
import { v3 } from './mesh.js';
import { pointTree } from './trimesh.js';

// name → what the panel shows beside "in air" and "on land".
export const BOID_RULES = {
  GOAL: { en: 'Goal', ko: '목표로 가기', props: { object: null, predict: false } },
  AVOID: { en: 'Avoid', ko: '피하기', props: { object: null, predict: false, fear: 0 } },
  AVOID_COLLISION: { en: 'Avoid Collision', ko: '부딪힘 피하기', props: { boids: true, deflectors: true, lookAhead: 2 } },
  SEPARATE: { en: 'Separate', ko: '떨어지기', props: {} },
  FLOCK: { en: 'Flock', ko: '무리 짓기', props: {} },
  FOLLOW_LEADER: { en: 'Follow Leader', ko: '대장 따르기', props: { object: null, distance: 1, queue: 0, line: false } },
  AVERAGE_SPEED: { en: 'Average Speed', ko: '평균 속도', props: { wander: 0, level: 0, speed: 0.5 } },
  FIGHT: { en: 'Fight', ko: '싸우기', props: { distance: 100, fleeDistance: 100 } },
};
export const RULE_SETS = ['FUZZY', 'RANDOM', 'AVERAGE'];
export const BOID_WHEN = ['ALWAYS', 'AFTER', 'NEAR_GOAL', 'NEAR_ENEMY', 'LOW_HEALTH', 'ON_LAND', 'IN_AIR'];
export const BOID_RELATIONS = ['NEUTRAL', 'FRIEND', 'ENEMY'];

export const defaultBoidRule = (type = 'GOAL') => ({ type, name: BOID_RULES[type].en, inAir: true, onLand: true, ...structuredClone(BOID_RULES[type].props) });
export const defaultBoidState = (name = 'State', rules = ['SEPARATE', 'FLOCK']) => ({ name, ruleSet: 'FUZZY', fuzzy: 0.5, when: 'ALWAYS', value: 1, rules: rules.map(defaultBoidRule) });
// Speeds are in units a second; accelerations in shares of the top speed a second; turns in half circles a second.
export const defaultBoids = () => ({
  flight: true, land: false, climb: false,
  airSpeedMin: 0, airSpeedMax: 10, airAcc: 0.5, airTurn: 0.5, airSpace: 1, landSmooth: 3,
  landSpeedMax: 5, landAcc: 0.5, landTurn: 0.5, landSpace: 1, jumpSpeed: 0, stickForce: 0, height: 1,
  health: 1, strength: 0.1, aggression: 2, accuracy: 1, range: 1, bank: 1, pitch: 1,
  states: [defaultBoidState('State')],
});

const ZERO = [0, 0, 0];
const clampLength = (v, most) => { const l = v3.len(v); return l > most ? v3.mul(v, most / l) : v; };
const tangentTo = (v, n) => v3.sub(v, v3.mul(n, v3.dot(v, n)));
/** Turns direction `from` towards `to` by at most `angle`. Both of length 1. */
function turnTo(from, to, angle) {
  const c = Math.max(-1, Math.min(1, v3.dot(from, to)));
  const all = Math.acos(c);
  if (all <= angle || all < 1e-9) return to;
  let side = v3.sub(to, v3.mul(from, c));
  if (v3.len(side) < 1e-9) side = v3.cross(from, Math.abs(from[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  side = v3.norm(side);
  return v3.norm(v3.add(v3.mul(from, Math.cos(angle)), v3.mul(side, Math.sin(angle))));
}

/** A new boid of a system with settings `b`, at p with speed v. */
export const bornBoid = (b, p, v, more = {}) => ({ ...more, p: [...p], v: [...v], health: b.health ?? 1, mode: b.flight === false ? 'FALL' : 'AIR', normal: [0, 0, 1], on: null, jumping: false });

/**
 * One frame of a crowd. `groups`: [{ b (settings), size, seed, friends (a Set of group numbers), enemies (the same), gravity, force(p, v),
 * fields(p) → [{ p, v, strength }], walls: [{ tree }] }]; `list`: living boids, each with `g` (its group) and `index`.
 * `env`: { time (frames), fps, dt (seconds), steps, random(), object(id) → { p, v } }.
 * Boids with no health left are gone: `alive` false.
 */
export function stepCrowd(groups, list, env) {
  if (!list.length) return;
  const at = new Float64Array(list.length * 3);
  list.forEach((b, i) => { at.set(b.p, i * 3); b.slot = i; });
  const tree = pointTree(at);
  const was = list.map((b) => ({ p: [...b.p], v: [...b.v] }));
  const first = new Map();
  const ranks = new Map();
  list.forEach((b) => { if (!first.has(b.g)) first.set(b.g, b); ranks.set(b, ranks.get(b.g) ?? 0); ranks.set(b.g, (ranks.get(b.g) ?? 0) + 1); });
  const byRank = new Map();
  for (const b of list) byRank.set(`${b.g}/${ranks.get(b)}`, b);
  const view = { groups, list, env, tree, was, first, rank: (b) => ranks.get(b), ranked: (g, r) => byRank.get(`${g}/${r}`) };
  const wants = list.map((b) => think(view, b));
  const own = groups.map((group) => ({ ...env, gravity: group.gravity, force: group.force, walls: group.walls }));
  list.forEach((b, i) => {
    for (let s = 0; s < env.steps; s++) move(groups[b.g].b, groups[b.g].size, b, wants[i], own[b.g], env.dt / env.steps);
  });
  for (const b of list) if (b.health <= 0) b.alive = false;
}

const landed = (b) => b.mode === 'LAND' || b.mode === 'CLIMB';
const topSpeed = (s, b) => (landed(b) || b.mode === 'FALL' ? s.landSpeedMax : s.airSpeedMax) ?? 5;
const space = (s, b) => Math.max(1e-3, (landed(b) ? s.landSpace : s.airSpace) ?? 1);
const isFriend = (view, b) => { const own = view.groups[b.g]; return (i) => { const o = view.list[i]; return o !== b && (o.g === b.g || own.friends.has(o.g)); }; };
const isEnemy = (view, b) => { const own = view.groups[b.g]; return (i) => own.enemies.has(view.list[i].g); };

/** The state a boid is in: the last one whose condition holds, or the first. */
function stateOf(view, b) {
  const { b: s } = view.groups[b.g];
  const holds = (state) => {
    const v = state.value ?? 1;
    switch (state.when) {
      case 'AFTER': return (view.env.time - b.born) / view.env.fps >= v;
      case 'LOW_HEALTH': return b.health < v;
      case 'ON_LAND': return landed(b);
      case 'IN_AIR': return !landed(b);
      case 'NEAR_ENEMY': return view.groups[b.g].enemies.size > 0 && view.tree.nearest(...b.p, v, 1, isEnemy(view, b)).length > 0;
      case 'NEAR_GOAL': { const goal = (s.states[0]?.rules ?? []).find((r) => r.type === 'GOAL' && r.object); const o = goal && view.env.object(goal.object); return Boolean(o) && v3.dist(o.p, b.p) < v; }
      default: return true;
    }
  };
  const states = s.states ?? [];
  for (let i = states.length - 1; i > 0; i--) if (holds(states[i])) return states[i];
  return states[0] ?? { rules: [] };
}

/** What a boid wants: { to (the way it would go), speed, goal (a place to land or climb to) } or null for going on as it is. */
function think(view, b) {
  const group = view.groups[b.g];
  const state = stateOf(view, b);
  const rules = (state.rules ?? []).filter((r) => (landed(b) ? r.onLand !== false : r.inAir !== false));
  if (!rules.length) return null;
  const ask = (rule) => RULES[rule.type]?.(view, b, rule, group.b) ?? null;
  if (state.ruleSet === 'RANDOM') return ask(rules[Math.floor(hash(b.index, group.seed) * rules.length)]);
  if (state.ruleSet === 'AVERAGE') {
    const all = rules.map(ask).filter(Boolean);
    if (!all.length) return null;
    const sum = all.reduce((v, w) => v3.add(v, v3.mul(v3.norm(w.to), w.speed)), ZERO);
    return { to: sum, speed: v3.len(sum) / all.length, goal: all.find((w) => w.goal)?.goal };
  }
  // Fuzzy: from the top down, the first rule that asks for something clearly other than what the boid is doing already.
  const speed = v3.len(b.v);
  let last = null;
  for (const rule of rules) {
    const want = ask(rule);
    if (!want) continue;
    last = want;
    if (v3.dist(v3.mul(v3.norm(want.to), want.speed), b.v) > (state.fuzzy ?? 0.5) * speed) return want;
  }
  return last;
}
const hash = (i, seed) => { let h = Math.imul(i + 1, 374761393) ^ Math.imul(seed + 1, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** Where a boid flying straight on would pass a surface nearer than `room`, as if it met it there: { t, normal (towards the boid's side) }, or null. */
function brush(tree, b, look, room) {
  const speed = v3.len(b.v);
  // As far on each time as nothing can be in the way.
  for (let t = 0; t < look;) {
    const p = v3.add(b.p, v3.mul(b.v, t));
    const near = tree.closest(p, (look - t) * speed + room);
    if (!near) return null;
    const normal = v3.norm(v3.sub(p, near.point));
    if (near.distance < room && v3.dot(normal, b.v) < 0.2 * speed) return { t, normal };
    t += Math.max(near.distance - room, room * 0.5) / speed;
  }
  return null;
}

const RULES = {
  GOAL(view, b, rule, s) {
    let best = null;
    const o = rule.object ? view.env.object(rule.object) : null;
    if (o) best = { ...o, pull: 1 };
    // Boid fields with a negative strength draw them, the strongest first.
    for (const f of view.groups[b.g].fields(b.p)) if (f.strength < 0 && -f.strength > (best?.pull ?? 0)) best = { p: f.p, v: f.v ?? ZERO, pull: -f.strength };
    if (!best) return null;
    const speed = topSpeed(s, b);
    let to = best.p;
    if (rule.predict) to = v3.add(to, v3.mul(best.v, v3.dist(to, b.p) / Math.max(1e-6, speed)));
    const way = v3.sub(to, b.p);
    const l = v3.len(way);
    if (l < 1e-6) return { to: b.v, speed: 0, goal: best };
    // As fast as it can, and slowing down in time to stop there.
    const brake = Math.max(1e-3, (landed(b) ? s.landAcc : s.airAcc) * speed);
    return { to: way, speed: Math.min(speed, Math.sqrt(2 * brake * l) * 0.8), goal: { ...best, p: to } };
  },
  AVOID(view, b, rule, s) {
    let worst = null;
    const add = (p, v, strength) => { const danger = strength; if (danger > (rule.fear ?? 0) && danger > (worst?.danger ?? 0)) worst = { p, v, danger }; };
    const o = rule.object ? view.env.object(rule.object) : null;
    if (o) add(o.p, o.v, 1 / (1 + v3.dist(o.p, b.p)));
    for (const f of view.groups[b.g].fields(b.p)) if (f.strength > 0) add(f.p, f.v ?? ZERO, f.strength);
    // Its enemies, by how much stronger they are than it is and how near.
    for (const { i, d } of view.groups[b.g].enemies.size ? view.tree.nearest(...b.p, Infinity, 3, isEnemy(view, b)) : []) {
      const e = view.list[i];
      const es = view.groups[e.g].b;
      add(view.was[i].p, view.was[i].v, ((es.strength ?? 0.1) * e.health) / Math.max(1e-6, (s.strength ?? 0.1) * b.health) / (1 + d));
    }
    if (!worst) return null;
    const speed = topSpeed(s, b);
    const from = rule.predict ? v3.add(worst.p, v3.mul(worst.v, v3.dist(worst.p, b.p) / Math.max(1e-6, speed))) : worst.p;
    const away = v3.sub(b.p, from);
    return { to: v3.len(away) > 1e-6 ? away : [1, 0, 0], speed };
  },
  AVOID_COLLISION(view, b, rule, s) {
    const speed = v3.len(b.v);
    if (speed < 1e-6) return null;
    const look = Math.max(1e-3, rule.lookAhead ?? 2);
    const size = view.groups[b.g].size;
    let soonest = look;
    let away = null;
    if (rule.deflectors !== false) {
      for (const wall of view.groups[b.g].walls) {
        const hit = wall.tree.ray(b.p, b.v, soonest) ?? brush(wall.tree, b, soonest, Math.max(size * 3, space(s, b) * 0.2));
        if (!hit) continue;
        const n = v3.dot(hit.normal, b.v) > 0 ? v3.mul(hit.normal, -1) : hit.normal;
        // The ground under one that walks, or that it is landing on, is no obstacle.
        if (b.on === wall || (s.land && n[2] > 0.7)) continue;
        soonest = hit.t;
        const along = tangentTo(b.v, n);
        // Along the wall, and off it the more the nearer it is.
        away = v3.add(v3.len(along) > speed * 0.05 ? v3.norm(along) : v3.norm(v3.cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v3.mul(n, 1.5 * (1 - hit.t / look) + 0.2));
      }
    }
    if (rule.boids !== false) {
      const touch = Math.max(size * 2, space(s, b) * 0.4);
      for (const { i } of view.tree.nearest(...b.p, speed * look * 2 + touch, 12, (k) => view.list[k] !== b)) {
        const o = view.was[i];
        const [dp, dv] = [v3.sub(o.p, b.p), v3.sub(o.v, b.v)];
        const closing = v3.dot(dv, dv);
        if (closing < 1e-12) continue;
        const t = -v3.dot(dp, dv) / closing;
        if (t <= 0 || t >= soonest) continue;
        const miss = v3.add(dp, v3.mul(dv, t));
        if (v3.len(miss) >= touch) continue;
        soonest = t;
        const side = v3.len(miss) > 1e-6 ? v3.mul(miss, -1) : v3.cross(b.v, [0, 0, 1]);
        away = v3.add(v3.norm(b.v), v3.mul(v3.norm(v3.len(side) > 1e-9 ? side : [1, 0, 0]), 1.5 * (1 - t / look) + 0.2));
      }
    }
    return away ? { to: away, speed } : null;
  },
  SEPARATE(view, b, rule, s) {
    const reach = space(s, b);
    let push = ZERO;
    for (const { i, d } of view.tree.nearest(...b.p, reach, 10, isFriend(view, b))) {
      const way = d > 1e-9 ? v3.mul(v3.sub(b.p, view.was[i].p), 1 / d) : v3.norm([Math.sin(b.index * 12.9), Math.sin(b.index * 7.2 + 1), Math.cos(b.index * 5.3)]);
      push = v3.add(push, v3.mul(way, 1 - d / reach));
    }
    const l = v3.len(push);
    if (l < 1e-9) return null;
    return { to: push, speed: topSpeed(s, b) * Math.min(1, l) };
  },
  FLOCK(view, b, rule, s) {
    const near = view.tree.nearest(...b.p, Infinity, 10, isFriend(view, b));
    if (!near.length) return null;
    let [p, v] = [ZERO, ZERO];
    for (const { i } of near) { p = v3.add(p, view.was[i].p); v = v3.add(v, view.was[i].v); }
    const want = v3.add(v3.mul(v, 1 / near.length), v3.sub(v3.mul(p, 1 / near.length), b.p));
    const l = v3.len(want);
    return l < 1e-9 ? null : { to: want, speed: Math.min(topSpeed(s, b), l) };
  },
  FOLLOW_LEADER(view, b, rule, s) {
    const o = rule.object ? view.env.object(rule.object) : null;
    const rank = view.rank(b);
    let lead = o;
    // Without an object the first living boid leads. In a line each follows the one before it; `queue` boids make a line.
    if (rule.line || !o) {
      const place = o ? rank : rank - 1;
      if (place < 0) return null;
      const heads = rule.line ? (rule.queue > 0 ? place % rule.queue === 0 : place === 0) : true;
      if (!(o && heads)) { const before = view.ranked(b.g, heads ? 0 : rank - 1); if (!before || before === b) return null; lead = view.was[before.slot]; }
    }
    if (!lead) return null;
    const speed = topSpeed(s, b);
    const pace = v3.len(lead.v);
    const distance = Math.max(0, rule.distance ?? 1);
    const ahead = pace > 1e-6 ? v3.mul(lead.v, 1 / pace) : null;
    const off = v3.sub(b.p, lead.p);
    if (ahead) {
      // In the leader's way: step aside.
      const front = v3.dot(off, ahead);
      const side = v3.sub(off, v3.mul(ahead, front));
      if (front > 0 && front < distance * 2 && v3.len(side) < distance) return { to: v3.add(v3.len(side) > 1e-6 ? v3.norm(side) : v3.norm(v3.cross(ahead, Math.abs(ahead[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v3.mul(ahead, 0.1)), speed };
    }
    const spot = ahead ? v3.sub(lead.p, v3.mul(ahead, distance)) : v3.add(lead.p, v3.mul(v3.len(off) > 1e-6 ? v3.norm(off) : [1, 0, 0], distance));
    const way = v3.sub(spot, b.p);
    const want = v3.add(v3.mul(way, 2), lead.v);
    const l = v3.len(want);
    return { to: l > 1e-9 ? want : b.v, speed: Math.min(speed, l) };
  },
  AVERAGE_SPEED(view, b, rule, s) {
    const random = view.env.random;
    let way = v3.len(b.v) > 1e-6 ? v3.norm(b.v) : v3.norm([random() - 0.5, random() - 0.5, landed(b) ? 0 : random() - 0.5]);
    // Wandering keeps a drifting thought of its own, so the path bends rather than trembles.
    if (rule.wander > 0) {
      b.whim = v3.norm(v3.add(b.whim ?? way, v3.mul([random() - 0.5, random() - 0.5, random() - 0.5], rule.wander)));
      way = v3.norm(v3.add(way, v3.mul(b.whim, rule.wander)));
    }
    if (rule.level > 0 && !landed(b)) way = v3.norm([way[0], way[1], way[2] * (1 - Math.min(1, rule.level))]);
    return { to: way, speed: (rule.speed ?? 0.5) * topSpeed(s, b) };
  },
  FIGHT(view, b, rule, s) {
    const group = view.groups[b.g];
    if (!group.enemies.size) return null;
    const enemies = view.tree.nearest(...b.p, rule.distance ?? 100, 1000, isEnemy(view, b));
    if (!enemies.length) return null;
    const power = (o) => (view.groups[o.g].b.strength ?? 0.1) * o.health;
    const theirs = enemies.reduce((sum, { i }) => sum + power(view.list[i]), 0);
    const ours = view.tree.nearest(...b.p, rule.distance ?? 100, 1000, isFriend(view, b)).reduce((sum, { i }) => sum + power(view.list[i]), power(b));
    const { i, d } = enemies[0];
    const e = view.list[i];
    const speed = topSpeed(s, b);
    if (theirs <= ours * (s.aggression ?? 2)) {
      // Within reach it strikes: `strength` of health a second, less the less accurate it is.
      if (d <= (s.range ?? 1) + group.size) { const luck = s.accuracy ?? 1; e.health -= (s.strength ?? 0.1) * view.env.dt * (luck + (1 - luck) * view.env.random()); }
      return { to: v3.sub(view.was[i].p, b.p), speed };
    }
    return d < (rule.fleeDistance ?? 100) ? { to: v3.sub(b.p, view.was[i].p), speed } : null;
  },
};

/** A floor may be walked on up to this slope; anything steeper has to be climbed. */
const WALKABLE = Math.cos((50 * Math.PI) / 180);

/** Changes a speed towards what is wanted, no faster than it can turn and speed up. */
function steer(v, want, top, acc, turn, h, flat = null) {
  if (!want) return v;
  let to = flat ? tangentTo(want.to, flat) : want.to;
  if (v3.len(to) < 1e-9) to = flat ? tangentTo(v, flat) : v;
  if (v3.len(to) < 1e-9) return v3.mul(v, Math.max(0, 1 - acc * h));
  to = v3.norm(to);
  const now = v3.len(v);
  const speed = Math.min(top, want.speed);
  const way = now > top * 0.02 ? turnTo(v3.mul(v, 1 / now), to, Math.max(0, turn) * Math.PI * h) : to;
  const change = v3.sub(v3.mul(way, speed), v3.mul(way, now));
  return v3.add(v3.mul(way, now), clampLength(change, Math.max(0, acc) * top * h));
}

function move(s, size, b, want, env, h) {
  const foot = Math.max(1e-4, size * (s.height ?? 1));
  const push = env.force ? env.force(b.p, b.v) : ZERO;
  const before = b.p;
  if (b.mode === 'AIR') {
    b.v = steer(b.v, want, s.airSpeedMax, s.airAcc, s.airTurn, h);
    const l = v3.len(b.v);
    if (l < (s.airSpeedMin ?? 0)) b.v = l > 1e-6 ? v3.mul(b.v, s.airSpeedMin / l) : [s.airSpeedMin, 0, 0];
    b.v = v3.add(b.v, v3.mul(push, h));
    b.v = clampLength(b.v, s.airSpeedMax);
    // Coming down to a goal that stands on the ground: slower the nearer, over a longer way the smoother it lands.
    if (s.land && want?.goal) {
      const under = standOn(env.walls, want.goal.p, (want.goal.radius ?? 0) + foot * 4, true);
      const flat = Math.hypot(want.goal.p[0] - b.p[0], want.goal.p[1] - b.p[1]);
      const ground = under && standOn(env.walls, b.p, 1e6, true);
      if (ground && flat < Math.max(space(s, b), s.landSpeedMax)) {
        const left = Math.max(0, ground.distance - foot);
        const most = Math.max(0.05 * s.landSpeedMax, (left / Math.max(0.1, (s.landSmooth ?? 3) * 0.1)));
        b.v = [b.v[0], b.v[1], Math.max(-most, Math.min(b.v[2], -Math.min(most, s.landSpeedMax)))];
        if (left <= v3.len(b.v) * h + foot * 0.25) { setDown(b, ground, foot); return; }
      }
    }
    b.p = v3.add(b.p, v3.mul(b.v, h));
    hitWall(s, b, before, size, env, false);
    return;
  }
  if (b.mode === 'FALL') {
    b.v = v3.add(b.v, v3.mul(v3.add(env.gravity, push), h));
    if (s.flight && !b.jumping) { b.mode = 'AIR'; return; }
    b.p = v3.add(b.p, v3.mul(b.v, h));
    hitWall(s, b, before, foot, env, true);
    return;
  }
  // On a surface: walking, or climbing with the surface as its ground.
  const here = b.on?.tree.closest(b.p, foot * 8 + v3.len(b.v) * h * 4);
  if (!here) { b.mode = 'FALL'; b.on = null; b.jumping = false; return; }
  const n = facing(here, b.normal);
  const up = want ? v3.sub(v3.add(b.p, v3.mul(v3.norm(want.to), 1)), b.p)[2] : 0;
  const rise = want?.goal ? want.goal.p[2] - b.p[2] : 0;
  // Up into the air: what it wants lies above the ground, or asks for more speed than its legs have.
  if (s.flight && want && b.mode === 'LAND' && (up > 0.35 && rise >= 0 && (!want.goal || rise > foot * 3) || want.speed > s.landSpeedMax * 1.05)) { b.mode = 'AIR'; b.on = null; b.v = v3.add(b.v, v3.mul(n, Math.max(0.1, s.airAcc * s.airSpeedMax * h))); return; }
  // A jump at something just out of reach.
  if ((s.jumpSpeed ?? 0) > 0 && b.mode === 'LAND' && want?.goal && rise > foot * 2) {
    const g = Math.max(1e-3, -env.gravity[2]);
    const flat = Math.hypot(want.goal.p[0] - b.p[0], want.goal.p[1] - b.p[1]);
    const jump = Math.min(s.jumpSpeed, Math.sqrt(2 * g * (rise + foot)) * 1.05);
    if (flat < Math.max(foot * 4, (s.landSpeedMax * jump) / g)) { const there = flat / Math.max(1e-6, jump / g); b.v = [...v3.mul(v3.norm([want.goal.p[0] - b.p[0], want.goal.p[1] - b.p[1], 0]), Math.min(s.landSpeedMax, there)).slice(0, 2), jump]; b.mode = 'FALL'; b.jumping = true; b.on = null; return; }
  }
  // A push has to be stronger than its grip to be felt.
  const shove = v3.len(push);
  const grip = s.stickForce ?? 0;
  let wish = want;
  if (b.mode === 'CLIMB' && want) {
    // Straight into the wall means up it.
    const flat = tangentTo(v3.norm(want.to), n);
    if (v3.len(flat) < 0.3 || (want.goal && want.goal.p[2] > b.p[2] + foot)) wish = { ...want, to: v3.add(flat, tangentTo([0, 0, 1], n)) };
  }
  b.v = steer(tangentTo(b.v, n), wish, s.landSpeedMax, s.landAcc, s.landTurn, h, n);
  if (shove > grip) {
    const extra = v3.mul(push, (1 - grip / shove) * h);
    b.v = v3.add(b.v, extra);
    const weight = b.mode === 'CLIMB' ? 0 : Math.max(0, -v3.dot(env.gravity, n));
    if (v3.dot(push, n) * (1 - grip / shove) > weight) { b.mode = 'FALL'; b.on = null; b.jumping = true; return; }
    b.v = tangentTo(b.v, n);
  }
  b.p = v3.add(b.p, v3.mul(b.v, h));
  // A wall ahead: up it, or along it. Another floor as high as a step is simply stepped onto.
  for (const wall of env.walls) {
    if (wall === b.on) continue;
    const hit = wall.tree.closest(b.p, foot * 1.05);
    if (!hit) continue;
    const wn = facing(hit, v3.sub(b.p, hit.point));
    if (wn[2] >= WALKABLE || s.climb) { if (v3.dot(b.v, wn) < 0 || hit.point[2] > here.point[2] + foot * 0.05) { setDown(b, { wall, hit, normal: wn }, foot); return; } } else { b.p = v3.add(hit.point, v3.mul(wn, foot * 1.06)); b.v = tangentTo(b.v, wn); }
  }
  const next = b.on.tree.closest(b.p, foot * 3 + v3.len(b.v) * h);
  if (!next) { b.mode = 'FALL'; b.on = null; b.jumping = false; return; }
  const nn = facing(next, n);
  // Off the edge of an open floor: the nearest point stays behind.
  const past = v3.sub(b.p, next.point);
  if (v3.len(tangentTo(past, nn)) > foot * 1.5) { b.mode = 'FALL'; b.on = null; b.jumping = false; return; }
  if (nn[2] < WALKABLE && !s.climb) {
    if (next.point[2] > here.point[2]) { b.p = before; b.v = ZERO; } else { b.mode = 'FALL'; b.on = null; b.jumping = false; }
    return;
  }
  b.p = v3.add(next.point, v3.mul(nn, foot));
  b.normal = nn;
  b.mode = nn[2] >= WALKABLE ? 'LAND' : 'CLIMB';
  b.v = tangentTo(b.v, nn);
}

/** The side of a surface that a direction looks at. */
const facing = (hit, towards) => (v3.dot(hit.normal, towards) < 0 ? v3.mul(hit.normal, -1) : hit.normal);

/** The walkable surface under a point: { wall, hit, normal, distance }. */
function standOn(walls, p, reach) {
  let best = null;
  for (const wall of walls) {
    const hit = wall.tree.ray(v3.add(p, [0, 0, 1e-4]), [0, 0, -1], best ? best.distance : reach);
    if (!hit) continue;
    const normal = facing(hit, [0, 0, 1]);
    if (normal[2] >= WALKABLE) best = { wall, hit, normal, distance: hit.t };
  }
  return best;
}

function setDown(b, { wall, hit, normal }, foot) {
  b.on = wall;
  b.normal = normal;
  b.p = v3.add(hit.point, v3.mul(normal, foot));
  b.v = tangentTo(b.v, normal);
  b.mode = normal[2] >= WALKABLE ? 'LAND' : 'CLIMB';
  b.jumping = false;
}

/** Flying or falling into something: onto it when it can stand or hold there, else off it. */
function hitWall(s, b, before, size, env, falling) {
  const way = v3.sub(b.p, before);
  for (const wall of env.walls) {
    let hit = wall.tree.ray(before, way, 1);
    if (!hit) { const near = wall.tree.closest(b.p, size); if (near) hit = near; }
    if (!hit) continue;
    const normal = facing(hit, v3.sub(before, hit.point));
    const stands = normal[2] >= WALKABLE;
    if ((falling || (s.land && b.v[2] < 0)) && ((stands && (s.land || s.climb || !s.flight)) || (!stands && s.climb))) { setDown(b, { wall, hit, normal }, size); return; }
    b.p = v3.add(hit.point, v3.mul(normal, size));
    const into = v3.dot(b.v, normal);
    if (into < 0) b.v = v3.sub(b.v, v3.mul(normal, into * 1.1));
    return;
  }
}
