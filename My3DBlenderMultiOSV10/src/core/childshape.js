// The shape of children along their parent: shorter, twisted round it, drawn together, kinked and roughened. `t`: how far along, 0 at the root
// (for a flying particle, how much of its life is over).
import { v3 } from './mesh.js';
import { curvePoints, mapped } from './curvemap.js';
import { cells, sizedNoise } from './texturenoise.js';

export const CHILD_KINKS = ['NONE', 'CURL', 'RADIAL', 'WAVE', 'BRAID', 'SPIRAL'];
export const defaultChildShape = () => ({
  childLength: 1, clump: 0, clumpShape: 0, kink: 'NONE', kinkAxis: 'Z', kinkAmplitude: 0.2, kinkClump: 1, kinkFrequency: 2, kinkShape: 0, kinkFlat: 0, twist: 0,
  rough: 0, roughSize: 1, roughRandom: 0, roughRandomSize: 1, roughThreshold: 0, roughEnd: 0, roughEndShape: 1,
  kinkSteps: 4, kinkAxisRandom: 0, kinkAmplitudeRandom: 0,
  clumpByCurve: false, clumpCurve: '~ 0,1 1,1', clumpNoise: false, clumpNoiseSize: 1, roughByCurve: false, roughCurve: '~ 0,1 1,1', twistByCurve: false, twistCurve: '~ 0,1 1,1',
});
/** Whether a system shapes its children at all. */
export const shapesChildren = (s) => (s.children ?? 0) > 0 && ((s.childLength ?? 1) < 1 || Boolean(s.clump || s.clumpByCurve || s.twist || s.rough || s.roughRandom || s.roughEnd || (s.kink && s.kink !== 'NONE' && s.kinkAmplitude)) || Boolean(s.textures?.length));

const along = (t, shape) => (shape < 0 ? t ** (1 + shape) : t ** (1 / Math.max(1e-6, 1 - shape)));
const add = (p, v, k = 1) => [p[0] + v[0] * k, p[1] + v[1] * k, p[2] + v[2] * k];
const turned = (v, axis, angle) => { const [c, s] = [Math.cos(angle), Math.sin(angle)]; return add(add(v3.mul(v, c), v3.cross(axis, v), s), axis, v3.dot(axis, v) * (1 - c)); };
const curved = (text, t) => mapped(curvePoints(text ?? '~ 0,1 1,1'), t, 0, 1);
/** How much of a child's twist is done at t: what its curve adds up to over `steps` pieces. */
const twistedBy = (s, t, steps) => {
  if (!s.twistByCurve) return t;
  let sum = 0;
  for (let i = 0; i < t * steps - 1e-9; i++) sum += curved(s.twistCurve, i / steps) * Math.min(1, t * steps - i);
  return sum / steps;
};
/** How far a child is drawn to its parent at t. */
function heldAt(s, by, t) {
  if (s.clumpByCurve) return (1 - curved(s.clumpCurve, t)) * by.clump;
  const clump = (s.clump ?? 0) * by.clump;
  const power = (s.clumpShape ?? 0) < 0 ? 1 + s.clumpShape : 1 + 9 * (s.clumpShape ?? 0);
  return clump ? Math.abs(clump) * (clump < 0 ? 1 - t : t) ** power : 0;
}
const PLAIN = { clump: 1, kinkAmp: 1, kinkFreq: 1, rough: 1, twist: 1 };
const noises = new Map();
/** A push by noise that belongs to a place; none at the root. */
function shaken(p, where, t, amount, size, axes) {
  if (!noises.has(size)) { if (noises.size > 32) noises.clear(); noises.set(size, sizedNoise('IMPROVED_PERLIN', size, false)); }
  const f = noises.get(size);
  const [x, y, z] = v3.mul(where, t);
  return axes.reduce((out, a, k) => add(out, a, amount * (2 * [f(x, y, z), f(y, z, x), f(z, x, y)][k] - 1)), p);
}

/**
 * One point of a child. `c`: { s (the system's settings), tex (its textures' factors, or null), axes (the emitter's own X, Y and Z, unit long), chance
 * (four numbers of the child, −1…1), home (where its root lies on the emitter, for the even roughness), start (from the parent's root to its own) }.
 */
export function shapedPoint(p, parent, direction, t, { s, tex, axes, chance, home, start, steps = 16 }) {
  const by = tex ?? PLAIN;
  let out = p;
  // Half of a texture's amount is no twist, less turns the other way.
  if (s.twist) out = add(parent, turned(v3.sub(out, parent), direction, s.twist * (2 * by.twist - 1) * twistedBy(s, t, steps) * 2 * Math.PI));
  const held = heldAt(s, by, t);
  if (held && s.clumpNoise && s.clumpNoiseSize) {
    // First to a bunch beside the parent: the nearest point of a Voronoi noise of that size.
    const { at } = cells(0, 0, 0);
    out = v3.lerp(out, axes.reduce((c, a, k) => add(c, a, at[k] * s.clumpNoiseSize), parent), held);
  }
  if (held) out = v3.lerp(out, parent, held);
  const kink = s.kink ?? 'NONE';
  const amplitude = kink === 'NONE' || kink === 'SPIRAL' ? 0 : (s.kinkAmplitude ?? 0.2) * by.kinkAmp * (1 - (s.kinkClump ?? 1) * held);
  if (amplitude) {
    const angle = along(t, s.kinkShape ?? 0) * (s.kinkFrequency ?? 2) * by.kinkFreq * Math.PI;
    const axis = axes['XYZ'.indexOf(s.kinkAxis ?? 'Z')];
    let side = v3.cross(direction, axis);
    if (v3.len(side) < 1e-4) side = v3.cross(direction, axes[('XYZ'.indexOf(s.kinkAxis ?? 'Z') + 1) % 3]);
    side = v3.norm(side);
    const from = v3.sub(out, parent);
    const flat = s.kinkFlat ?? 0;
    if (kink === 'RADIAL') {
      if (flat) out = add(out, direction, -flat * v3.dot(from, direction));
      out = add(out, from, amplitude * Math.sin(angle));
    } else if (kink === 'WAVE') {
      if (flat) out = add(out, add(v3.mul(axis, v3.dot(from, axis)), from, -1), flat);
      out = add(out, side, amplitude * Math.sin(angle));
    } else if (kink === 'CURL') {
      if (flat) out = add(out, from, -flat);
      out = add(out, turned(side, direction, angle), amplitude);
    } else {
      // Three bunches, by which side of the parent a child is on, each a third of a turn behind the other.
      const across = v3.cross(direction, side);
      const bunch = v3.dot(start, side) > v3.len(start) * 0.5 ? 0 : v3.dot(start, across) > 0 ? 1 : 2;
      const place = (a) => [Math.cos(a), 0.5 * Math.sin(2 * a)];
      const [now, first] = [place(angle + (bunch * 2 * Math.PI) / 3), place((bunch * 2 * Math.PI) / 3)];
      out = add(add(out, side, amplitude * (now[0] - first[0])), across, amplitude * (now[1] - first[1]));
    }
  }
  if (s.roughByCurve) return s.rough ? shaken(out, home, t, s.rough * by.rough * curved(s.roughCurve, t), s.roughSize ?? 1, axes) : out;
  if (s.rough) out = shaken(out, home, t, s.rough * by.rough, s.roughSize ?? 1, axes);
  if (s.roughRandom && Math.abs(chance[3]) >= (s.roughThreshold ?? 0)) out = shaken(out, chance, t, s.roughRandom * by.rough, s.roughRandomSize ?? 1, axes);
  if (s.roughEnd) { const k = s.roughEnd * by.rough * t ** (s.roughEndShape ?? 1); out = add(add(out, axes[0], chance[0] * k), axes[1], chance[1] * k); }
  return out;
}

/** What a spiral puts on the end of a strand: a logarithmic one that goes on the way the parent was going. */
function spiral(tip, direction, { s, tex, axes, chance }) {
  const by = tex ?? PLAIN;
  const pieces = Math.max(1, Math.round(s.kinkSteps ?? 4)) - 1;
  const size = (s.kinkAmplitude ?? 0.2) * by.kinkAmp * (1 - heldAt(s, by, 1)) * (1 - (s.kinkAmplitudeRandom ?? 0) * Math.abs(chance[2]));
  const turns = (s.kinkFrequency ?? 2) * by.kinkFreq;
  const growth = ((s.kinkShape ?? 0) * 1.618033988749895) / (2 * Math.PI);
  const lean = Math.atan(growth);
  const axis = axes['XYZ'.indexOf(s.kinkAxis ?? 'Z')];
  const across = (a) => add(a, direction, -v3.dot(a, direction));
  let side = across(axis);
  if (v3.len(side) < 1e-4) side = across(axes[('XYZ'.indexOf(s.kinkAxis ?? 'Z') + 1) % 3]);
  const about = chance[3] * (s.kinkAxisRandom ?? 0) * Math.PI + (s.twist ? s.twist * (2 * by.twist - 1) * twistedBy(s, 1, 16) * 2 * Math.PI : 0);
  side = turned(v3.norm(side), direction, about);
  return Array.from({ length: pieces }, (_, i) => {
    const angle = ((i + 1) / pieces) * turns * 2 * Math.PI;
    const far = size * Math.exp(growth * angle);
    return add(add(tip, direction, far * Math.sin(angle + lean) - size * Math.sin(lean)), side, size * Math.cos(lean) - far * Math.cos(angle + lean));
  });
}

/** A strand as a whole: cut to its length, its points spread over what is left. `roots`: the parent's strand. */
export function shapedStrand(points, roots, c) {
  const n = points.length - 1;
  const full = Math.max(0, Math.min(1, (c.s.childLength ?? 1) * (c.tex?.length ?? 1)));
  const at = (list, x) => { const i = Math.min(n - 1, Math.floor(x)); return i < 0 ? list[0] : v3.lerp(list[i], list[i + 1], x - i); };
  const start = v3.sub(points[0], roots[0]);
  let direction = [0, 0, 1];
  const out = points.map((_, i) => {
    const t = (i / Math.max(1, n)) * full;
    const j = Math.min(n - 1, Math.floor(t * n));
    direction = v3.norm(j < 0 ? [0, 0, 1] : v3.sub(roots[j + 1], roots[j]));
    return shapedPoint(at(points, t * n), at(roots, t * n), direction, t, { ...c, start, steps: Math.max(1, n) });
  });
  return c.s.kink === 'SPIRAL' && c.s.kinkAmplitude !== 0 ? [...out, ...spiral(out.at(-1), direction, c)] : out;
}
