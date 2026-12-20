// The points an OpenVDB file holds, as a volume object shows and renders them: where each is, how large, what colour, how fast and how old;
// and the way back, from particles and liquids to a file.
import { Vector3 } from 'three';
import { indexToWorld, isPoints } from './vdb.js';
import { pointGrid } from './vdbpoints.js';
import { volumeContent } from './volumeobj.js';

/** What a volume that shows a file starts with for its points. A radius of 0 is taken from how close the points stand. */
export const defaultPoints = () => ({ pointsShown: true, pointRadius: 0, pointScale: 1, pointSize: '', pointColour: '', pointsMost: 100000 });
/** The names an attribute may have when none is chosen. */
const NAMES = { size: ['pscale', 'radius', 'size'], colour: ['Cd', 'color', 'colour', 'Color'], speed: ['velocity', 'v', 'vel', 'particles_velocity', 'particles_velocity_secondary'], age: ['age'], life: ['life', 'lifetime', 'particles_life_secondary'], number: ['id', 'index'] };

const attributeOf = (grid, what, wanted, wide) => {
  if (wanted === 'NONE') return null;
  const list = grid.points.attributes.filter((a) => a.data?.length === grid.points.count * wide && a.wide === wide);
  return wanted ? list.find((a) => a.name === wanted) ?? null : NAMES[what].map((name) => list.find((a) => a.name === name)).find(Boolean) ?? null;
};
export const pointGrids = (data, frame) => (data.kind === 'FILE' ? volumeContent(data, frame).grids.filter((g) => isPoints(g) && !g.error && g.points?.count) : []);
/** The attributes with `wide` numbers a point that a volume's points have: names for the interface. */
export const pointAttributes = (data, frame, wide) => [...new Set(pointGrids(data, frame).flatMap((g) => g.points.attributes.filter((a) => a.wide === wide && typeof a.data?.[0] === 'number').map((a) => a.name)))];

const HELD = new WeakMap();
/**
 * The points a volume shows at a frame, in its object's space: { count, total, position, radius, colour, speed, age, life, number } with typed arrays
 * (null where the file has none of it), or null without any. Above `pointsMost` an even share of them is taken.
 */
export function volumePoints(obj, frame) {
  const { data } = obj;
  if (data.kind !== 'FILE' || data.pointsShown === false) return null;
  const grids = pointGrids(data, frame);
  if (!grids.length) return null;
  const set = { ...defaultPoints(), ...data };
  const key = JSON.stringify([set.pointRadius, set.pointScale, set.pointSize, set.pointColour, set.pointsMost, grids.length]);
  const held = HELD.get(grids[0]);
  if (held?.key === key) return held.cloud;
  const total = grids.reduce((n, g) => n + g.points.count, 0);
  const count = Math.min(total, Math.max(1, Math.round(set.pointsMost)));
  const cloud = { count, total, position: new Float32Array(count * 3), radius: new Float32Array(count), colour: null, speed: null, age: null, life: null, number: null };
  const place = [0, 0, 0];
  let [base, q] = [0, 0];
  for (const g of grids) {
    const { points } = g;
    const size = attributeOf(g, 'size', set.pointSize, 1);
    const origin = indexToWorld(g.transform, [0, 0, 0]);
    const voxel = Math.hypot(...indexToWorld(g.transform, [1, 0, 0]).map((x, k) => x - origin[k]));
    const plain = set.pointRadius > 0 ? set.pointRadius : voxel * 0.25;
    const extra = [['colour', 3, set.pointColour], ['speed', 3, ''], ['age', 1, ''], ['life', 1, ''], ['number', 1, '']].map(([what, wide, wanted]) => [what, wide, attributeOf(g, what, wanted, wide)]).filter((x) => x[2]);
    for (const [what, wide] of extra) cloud[what] ??= new Float32Array(count * wide).fill(what === 'colour' ? 1 : 0);
    for (; q < count; q++) {
      const i = Math.floor(((q + 0.5) * total) / count) - base;
      if (i >= points.count) break;
      for (let k = 0; k < 3; k++) place[k] = points.position[i * 3 + k];
      cloud.position.set(indexToWorld(g.transform, place), q * 3);
      cloud.radius[q] = Math.max(0, size ? Number(size.data[i]) : plain) * set.pointScale;
      for (const [what, wide, a] of extra) for (let k = 0; k < wide; k++) cloud[what][q * wide + k] = Number(a.data[i * wide + k]);
    }
    base += points.count;
  }
  HELD.set(grids[0], { key, cloud });
  return cloud;
}

/** The box the points fill, spheres and all. */
export function pointsBox(cloud) {
  const out = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < cloud.count; i++) for (let k = 0; k < 3; k++) { const x = cloud.position[i * 3 + k]; out.min[k] = Math.min(out.min[k], x - cloud.radius[i]); out.max[k] = Math.max(out.max[k], x + cloud.radius[i]); }
  return out;
}

const BALLS = new Map();
/** A ball of triangles that fills as much space as one of radius 1; rounder the fewer there are: { verts, normals, faces }. */
export function ballFor(count) {
  const cuts = count <= 4000 ? 2 : count <= 20000 ? 1 : 0;
  if (BALLS.has(cuts)) return BALLS.get(cuts);
  const g = (1 + Math.sqrt(5)) / 2;
  const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const normals = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(unit);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let c = 0; c < cuts; c++) {
    const mids = new Map();
    const mid = (a, b) => { const key = a < b ? `${a},${b}` : `${b},${a}`; if (!mids.has(key)) { mids.set(key, normals.length); normals.push(unit(normals[a].map((x, k) => x + normals[b][k]))); } return mids.get(key); };
    faces = faces.flatMap(([a, b, d]) => { const [x, y, z] = [mid(a, b), mid(b, d), mid(d, a)]; return [[a, x, z], [b, y, x], [d, z, y], [x, y, z]]; });
  }
  const volume = faces.reduce((s, [a, b, d]) => { const [p, q, r] = [normals[a], normals[b], normals[d]]; return s + (p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6; }, 0);
  const grow = Math.cbrt((4 * Math.PI) / 3 / volume);
  const ball = { verts: normals.map((v) => v.map((x) => x * grow)), normals, faces };
  BALLS.set(cuts, ball);
  return ball;
}

/**
 * Particles as a grid of points for a file, in world space. `points` are places, each perhaps with size, velocity, age, life and index (as
 * particlesAt gives them); `speeds`: three numbers a point; `kinds`: 0 liquid, 1 spray, 2 foam, 3 bubble; `size`: the radius of those that have none.
 */
export function particleGrid(points, { name = 'particles', frame = 1, speeds = null, kinds = null, size = null } = {}) {
  const numbers = (type, read) => type.from(points, read);
  const attributes = [];
  const have = (get) => points.length > 0 && points.every((p) => get(p) != null);
  if (speeds) attributes.push({ name: 'velocity', type: 'vec3s', data: Float32Array.from(speeds) });
  else if (have((p) => p.velocity)) attributes.push({ name: 'velocity', type: 'vec3s', data: Float32Array.from(points.flatMap((p) => [...p.velocity].slice(0, 3))) });
  if (size != null || have((p) => p.size)) attributes.push({ name: 'pscale', type: 'float', data: numbers(Float32Array, (p) => p.size ?? size) });
  if (have((p) => p.birth)) attributes.push({ name: 'age', type: 'float', data: numbers(Float32Array, (p) => Math.max(0, frame - p.birth)) });
  if (have((p) => p.life)) attributes.push({ name: 'life', type: 'float', data: numbers(Float32Array, (p) => p.life) });
  if (have((p) => p.index)) attributes.push({ name: 'id', type: 'int32', data: numbers(Int32Array, (p) => p.index) });
  const groups = {};
  if (kinds) for (const [k, kind] of ['liquid', 'spray', 'foam', 'bubble'].entries()) if (kinds.includes(k)) groups[kind] = Uint8Array.from(kinds, (x) => Number(x === k));
  return pointGrid({ name, position: Float32Array.from(points.flatMap((p) => [p[0], p[1], p[2]])), attributes, groups });
}

/** The points in the world, for who needs them there: calls `each(place, radius, i)`. */
export function eachPoint(cloud, world, each) {
  const p = new Vector3();
  const e = world.elements;
  const scale = Math.cbrt(Math.abs(world.determinant())) || Math.hypot(e[0], e[1], e[2]);
  for (let i = 0; i < cloud.count; i++) { if (cloud.radius[i] <= 0) continue; p.set(cloud.position[i * 3], cloud.position[i * 3 + 1], cloud.position[i * 3 + 2]).applyMatrix4(world); each([p.x, p.y, p.z], cloud.radius[i] * scale, i); }
}
