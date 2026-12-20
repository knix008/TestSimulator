// Nodes of the first set that give fields, between nodes of this one. The rest of that set goes through its own run().
import { NORMAL, ATTRIBUTE, EXISTS, INDEX } from './inputs.js';
import { perElement, toType } from './field.js';

const oldChance = (i, seed) => { const h = Math.imul(i + 1, 2654435761) ^ Math.imul(seed | 0, 40503); return (((h ^ (h >>> 15)) >>> 0) % 100000) / 100000; };
const TRUTH = { AND: (a, b) => a && b, OR: (a, b) => a || b, NOT: (a) => !a, XOR: (a, b) => a !== b };
export const formerNodes = {
  NORMAL: () => ({ Normal: NORMAL }),
  RANDOM_VALUE: (n) => ({ Value: perElement([INDEX, n.f('Min'), n.f('Max'), n.f('Seed')], ['VALUE'], (i, a, b, s) => a + (b - a) * oldChance(i, s))[0] }),
  NAMED_ATTRIBUTE: (n) => { const name = n.node.values?.name ?? 'attribute'; return { Attribute: ATTRIBUTE(name, 'VALUE'), Exists: toType(EXISTS(name), 'VALUE') }; },
  BOOLEAN_MATH: (n) => { const fn = TRUTH[n.node.values?.operation ?? 'AND']; return { Result: perElement([n.f('A'), n.f('B')], ['VALUE'], (a, b) => (fn(a > 0.5, b > 0.5) ? 1 : 0))[0] }; },
};
