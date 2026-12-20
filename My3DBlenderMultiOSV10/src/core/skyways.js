// Where light from the world is looked for: places in a table of its bright parts, and portals, flat openings that light comes in through. Both tell how often
// a way is picked, per solid angle, so that rays that bounce out into the world can share it with them (rays.js, shareOf).
import { lampHit, sampleLamp } from './lamps.js';
import { v3 } from './mesh.js';

export const SKY_CELLS = [192, 96];
export const skyDirection = (x, y) => { const [a, t] = [x * 2 * Math.PI, y * Math.PI]; return [Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t)]; };
const cellChance = (table, cell, sin) => (table.weight[cell] * SKY_CELLS[0] * SKY_CELLS[1]) / (2 * Math.PI * Math.PI * Math.max(1e-6, sin));

/** An area lamp that only shows the way in: light from the world comes through it along its own direction. */
export const portalOf = (light) => ({ ...light, kind: 'AREA', energy: 1, color: [1, 1, 1], spread: Math.PI / 2 });
const openTo = (portals, pos) => portals.filter((p) => v3.dot(p.direction, v3.sub(pos, p.position)) > 1e-6);

/** How often drawWay goes this way from a place. */
export function wayChance({ table, portals }, pos, d) {
  const open = portals ? openTo(portals, pos) : [];
  let chance = 0;
  if (table) {
    const [W, H] = SKY_CELLS;
    const turn = Math.atan2(d[1], d[0]) / (2 * Math.PI);
    const high = Math.acos(Math.max(-1, Math.min(1, d[2])));
    const cell = Math.min(H - 1, Math.floor((high / Math.PI) * H)) * W + Math.min(W - 1, Math.floor((turn < 0 ? turn + 1 : turn) * W));
    chance = cellChance(table, cell, Math.hypot(d[0], d[1])) * (open.length ? 0.5 : 1);
  }
  for (const p of open) chance += ((lampHit(p, pos, d)?.pdf ?? 0) * (table ? 0.5 : 1)) / open.length;
  return chance;
}
/** A way into the world from a place, or null where no portal opens to it. */
export function drawWay(ways, pos, random) {
  const { table, portals } = ways;
  const open = portals ? openTo(portals, pos) : [];
  if (open.length && (!table || random() < 0.5)) return sampleLamp(open[Math.min(open.length - 1, Math.floor(random() * open.length))], pos, random)?.toLight ?? null;
  if (!table) return null;
  const { total, weight } = table;
  const r = random() * total[total.length - 1];
  let [lo, hi] = [0, weight.length - 1];
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (total[m] <= r) lo = m; else hi = m - 1; }
  const [W, H] = SKY_CELLS;
  return skyDirection(((lo % W) + random()) / W, (Math.floor(lo / W) + random()) / H);
}
