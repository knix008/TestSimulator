// Every particle of a system as the modifiers that follow particles need it: where it is, how it is turned, how large, and whether it is there at all.
import { worldMatrix } from './doc.js';
import { v3 } from './mesh.js';
import { particleSize, particleTurns } from './particleinst.js';
import { emissionAt, particlesAt, spawnList } from './physics.js';

/** In the world: { at, turn, size, state, index, age, child (its number, for children), path (the hair, or none) }. */
export function particleStates(doc, obj, system, frame) {
  const list = particlesAt(doc, obj, system, frame); const turnOf = particleTurns(doc, obj, system, frame); const parents = Math.round(list.length / (1 + Math.max(0, system.children ?? 0)));
  const m = worldMatrix(doc, obj).elements; const up = v3.norm([m[8], m[9], m[10]]); const ahead = v3.norm([m[4], m[5], m[6]]);
  const hairs = system.kind === 'HAIR' ? spawnList(doc, obj, system) : [];
  const out = list.map((p, i) => {
    const hair = system.kind === 'HAIR'; const at = hair ? p.at(-1) : [p[0], p[1], p[2]]; const child = i < parents ? undefined : i - parents;
    return { at: [...at], turn: turnOf(p, i).turn.clone(), size: particleSize(system, p.index ?? i, p), state: 'ALIVE', index: p.index ?? i, child, ...(hair ? { path: p.map((q) => [q[0], q[1], q[2]]), up, ahead, root: child === undefined ? hairs[p.index ?? i]?.dir : undefined } : {}) };
  });
  // Those not born yet wait where they will start; those that died stay where they were last.
  if (system.kind !== 'HAIR' && !system.fluidSource) emissionAt(doc, obj, system, frame).forEach((e, index) => { if (e.state !== 'ALIVE') { const p = Object.assign([...e.now], { index }); out.push({ at: [...e.now], turn: turnOf(p, index).turn.clone(), size: particleSize(system, index, p), state: e.state, index }); } });
  return out;
}
export { particleSize };
