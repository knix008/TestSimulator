// How an armature looks: the lines and faces of its bones in its own space, by how bones are displayed, with the colours of what is selected. A view
// turns the lists into pictures (ui/bonesview.js); `owner` tells which bone each line and triangle belongs to, so that it can be found with the pointer.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { chainOf, iksOf } from './ikchain.js';
import { bonePoseMatrices, restBoneMatrix } from './armature.js';
import { boneSegments, isBendy } from './bbone.js';
import { boneLength, boneVisible, headOn, isHeld, shownCollections, tailOn } from './bonekit.js';
import { edgeMap } from './mesh.js';

const DEG = Math.PI / 180;
export const BONE_DISPLAYS = ['OCTAHEDRAL', 'STICK', 'BBONE', 'ENVELOPE', 'WIRE'];
export const ENVELOPE = { head: 0.1, tail: 0.05, distance: 0.25, weight: 1, multiply: false };

// ─────────────── colours

const hsl = (h, s, l) => [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); });
const HUES = [0, 22, 45, 80, 125, 160, 185, 210, 235, 265, 290, 325];
/** Ready-made colours: [plain, selected, active], twelve around the wheel, then five softer ones and three greys. */
export const BONE_PALETTES = Object.fromEntries([
  ...HUES.map((h) => [hsl(h, 0.85, 0.36), hsl(h, 0.9, 0.58), hsl(h, 1, 0.8)]),
  ...[10, 50, 140, 200, 280].map((h) => [hsl(h, 0.32, 0.45), hsl(h, 0.5, 0.65), hsl(h, 0.7, 0.84)]),
  ...[0.12, 0.45, 0.8].map((l) => [[l, l, l], [0.35, 0.7, 0.95], [0.75, 0.92, 1]]),
].map((c, i) => [`THEME${String(i + 1).padStart(2, '0')}`, c]));
export const CUSTOM_COLOR = { normal: [0.4, 0.4, 0.4], select: [0.35, 0.7, 0.95], active: [0.75, 0.92, 1] };
const PLAIN = { EDIT: [[0.36, 0.36, 0.38], [1, 0.55, 0.12], [1, 0.78, 0.45]], POSE: [[0.44, 0.44, 0.47], [0.31, 0.66, 0.98], [0.66, 0.88, 1]] };
/** What colours a bone has been given, or null: in Pose Mode its own there goes first. */
export function boneColors(arm, bone, mode = 'POSE') {
  if (arm.showColors === false) return null;
  for (const c of mode === 'EDIT' ? [bone.color] : [bone.poseColor, bone.color]) {
    if (!c?.palette || c.palette === 'DEFAULT') continue;
    if (c.palette !== 'CUSTOM') return BONE_PALETTES[c.palette] ?? null;
    const own = { ...CUSTOM_COLOR, ...c.custom };
    return [own.normal, own.select, own.active];
  }
  return null;
}

// ─────────────── shapes

const RING = 16;
const CIRCLE = Array.from({ length: RING }, (_, i) => [Math.cos((i / RING) * Math.PI * 2), Math.sin((i / RING) * Math.PI * 2)]);
const LIGHT = new Vector3(0.35, -0.55, 0.76).normalize();

class Drawing {
  constructor() { Object.assign(this, { lines: [], lineColors: [], lineOwner: [], lineWidth: [], faces: [], faceColors: [], faceOwner: [], dots: [], dotColors: [], dotOn: [], labels: [] }); }
  line(a, b, color, owner, width = 1) { this.lines.push(a.x, a.y, a.z, b.x, b.y, b.z); this.lineColors.push(...color, ...color); this.lineOwner.push(owner); this.lineWidth.push(width); }
  face(a, b, c, color, owner) {
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const shade = 0.62 + 0.38 * Math.abs(n.dot(LIGHT));
    this.faces.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.faceColors.push(color[0] * shade, color[1] * shade, color[2] * shade);
    this.faceOwner.push(owner);
  }
  dot(p, color, on) { this.dots.push(...p); this.dotColors.push(...color); this.dotOn.push(on); }
}
const v = (x, y, z) => new Vector3(x, y, z);
const OCTA = [[1, 2, 0], [2, 3, 0], [3, 4, 0], [4, 1, 0], [2, 1, 5], [3, 2, 5], [4, 3, 5], [1, 4, 5]];
const OCTA_LINES = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [4, 1], [1, 5], [2, 5], [3, 5], [4, 5]];

function octahedron(out, m, l, ink, owner, solid) {
  const w = l * 0.1;
  const p = [v(0, 0, 0), v(w, w, 0), v(0, w, w), v(-w, w, 0), v(0, w, -w), v(0, l, 0)].map((q) => q.applyMatrix4(m));
  if (solid) for (const [a, b, c] of OCTA) out.face(p[a], p[b], p[c], ink.fill, owner);
  for (const [a, b] of OCTA_LINES) out.line(p[a], p[b], ink.line, owner);
}
/** A bendy bone: a box for each of its pieces. */
function box(out, m, cuts, size, ink, owner, solid) {
  const [x, z] = size;
  const rings = cuts.map((c) => [[-x, -z], [x, -z], [x, z], [-x, z]].map(([a, b]) => v(a, 0, b).applyMatrix4(c).applyMatrix4(m)));
  rings.forEach((r, k) => {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      out.line(r[i], r[j], ink.line, owner);
      const next = rings[k + 1];
      if (!next) continue;
      out.line(r[i], next[i], ink.line, owner);
      if (solid) { out.face(r[i], next[i], next[j], ink.fill, owner); out.face(r[i], next[j], r[j], ink.fill, owner); }
    }
  });
  if (solid) for (const r of [rings[0], rings.at(-1)]) { out.face(r[0], r[1], r[2], ink.fill, owner); out.face(r[0], r[2], r[3], ink.fill, owner); }
}
/** A bone with two round ends: lines around both, in three planes, and lines between. */
function envelope(out, m, l, r1, r2, ink, owner, solid, color = ink.line) {
  const at = (x, y, z) => v(x, y, z).applyMatrix4(m);
  const circles = (y, r) => { for (let i = 0; i < RING; i++) { const [[a, b], [c, d]] = [CIRCLE[i], CIRCLE[(i + 1) % RING]]; out.line(at(a * r, y, b * r), at(c * r, y, d * r), color, owner); out.line(at(a * r, y + b * r, 0), at(c * r, y + d * r, 0), color, owner); out.line(at(0, y + a * r, b * r), at(0, y + c * r, d * r), color, owner); } };
  circles(0, r1); circles(l, r2);
  for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) out.line(at(x * r1, 0, z * r1), at(x * r2, l, z * r2), color, owner);
  if (!solid) return;
  // Half a ball at either end and a tube between them.
  const rings = [];
  for (let k = 0; k <= 4; k++) { const a = (-90 + k * 22.5) * DEG; rings.push([Math.sin(a) * r1, Math.cos(a) * r1]); }
  for (let k = 0; k <= 4; k++) { const a = k * 22.5 * DEG; rings.push([l + Math.sin(a) * r2, Math.cos(a) * r2]); }
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < RING; i += 2) {
    const [[a, b], [c, d]] = [CIRCLE[i], CIRCLE[(i + 2) % RING]];
    const [[y1, s1], [y2, s2]] = [rings[k], rings[k + 1]];
    const q = [at(a * s1, y1, b * s1), at(c * s1, y1, d * s1), at(c * s2, y2, d * s2), at(a * s2, y2, b * s2)];
    if (s1 > 1e-9) out.face(q[0], q[1], q[2], ink.fill, owner);
    if (s2 > 1e-9) out.face(q[0], q[2], q[3], ink.fill, owner);
  }
}
/** Where an object that stands for a bone goes, from its own space to the armature's. */
export function shapeMatrix(arm, i, poses) {
  const { shape } = arm.bones[i];
  const other = shape.override ? arm.bones.findIndex((b) => b.name === shape.override) : -1;
  const size = shape.useBoneSize === false ? 1 : boneLength(arm.bones[i]);
  const own = new Matrix4().compose(v(...(shape.translation ?? [0, 0, 0])), new Quaternion().setFromEuler(new Euler(...(shape.rotation ?? [0, 0, 0]).map((a) => a * DEG), 'ZYX')), v(...(shape.scale ?? [1, 1, 1]).map((s) => s * size)));
  return poses[other >= 0 ? other : i].clone().multiply(own);
}

/**
 * Draws an armature. `mode`: OBJECT, EDIT or POSE; `posed`: the armature with its constraints worked out; `shapeOf(id)`: the mesh of an object that
 * stands for a bone. Returns flat lists of numbers.
 */
export function drawBones(arm, { mode = 'OBJECT', posed = arm, shapeOf = null, solid = true, plain = null } = {}) {
  const out = new Drawing();
  const editing = mode === 'EDIT';
  const rests = arm.bones.map((b) => restBoneMatrix(b));
  const poses = editing ? rests : bonePoseMatrices(posed);
  const atRest = editing || arm.posePosition === 'REST';
  const shown = shownCollections(arm);
  const picking = mode !== 'OBJECT';
  arm.bones.forEach((b, i) => {
    if (!boneVisible(arm, i, editing ? 'EDIT' : 'POSE', shown)) return;
    const m = poses[i];
    const l = boneLength(b);
    const [on, act] = [picking && Boolean(b.sel), picking && i === arm.active];
    const given = boneColors(arm, b, mode);
    const set = given ?? PLAIN[editing ? 'EDIT' : 'POSE'];
    const base = plain ?? set[on ? (act ? 2 : 1) : 0];
    const driven = !editing && !plain && !given && !on && Boolean(b.constraints?.length || b.ik);
    const line = plain ?? (on ? base : driven ? [0.2, 0.55, 0.3] : given ? base : [0.08, 0.08, 0.09]);
    const ink = { line, fill: on && !given ? base.map((x) => x * 0.75) : plain ? base : set[on ? (act ? 2 : 1) : 0] };
    const custom = !editing && arm.showShapes !== false && b.shape?.object && shapeOf ? shapeOf(b.shape.object) : null;
    const kind = b.displayType && b.displayType !== 'ARMATURE_DEFINED' ? b.displayType : arm.displayType ?? 'OCTAHEDRAL';
    const full = solid && !b.showWire;
    if (custom?.verts?.length) {
      const own = shapeMatrix(arm, i, poses);
      const pts = custom.verts.map((p) => v(p[0], p[1], p[2]).applyMatrix4(own));
      const width = Math.max(1, b.shape.wireWidth ?? 1);
      for (const e of edgeMap(custom).values()) out.line(pts[e.a], pts[e.b], plain ?? (given || on ? base : line), i, width);
      for (const [p, q] of custom.loose ?? []) out.line(pts[p], pts[q], plain ?? (given || on ? base : line), i, width);
      if (full) for (const f of custom.faces) for (let k = 1; k + 1 < f.length; k++) out.face(pts[f[0]], pts[f[k]], pts[f[k + 1]], ink.fill, i);
    } else if (kind === 'ENVELOPE') {
      const e = { ...ENVELOPE, ...b.envelope };
      const r1 = isHeld(b) ? { ...ENVELOPE, ...arm.bones[b.parent].envelope }.tail : e.head;
      envelope(out, m, l, r1, e.tail, ink, i, full);
      if (picking && on && b.deform !== false) envelope(out, m, l, r1 + e.distance, e.tail + e.distance, ink, i, false, [0.75, 0.75, 0.8]);
    } else if (kind === 'BBONE') {
      const cuts = isBendy(b) ? boneSegments(posed, i, atRest ? null : poses, rests) : [new Matrix4(), new Matrix4().setPosition(0, l, 0)];
      box(out, m, cuts, [b.bbone?.x ?? 0.1, b.bbone?.z ?? 0.1], ink, i, full);
    } else if (kind === 'WIRE' || kind === 'STICK') {
      const cuts = isBendy(b) && kind === 'WIRE' ? boneSegments(posed, i, atRest ? null : poses, rests).map((c) => v(0, 0, 0).applyMatrix4(c).applyMatrix4(m)) : [v(0, 0, 0).applyMatrix4(m), v(0, l, 0).applyMatrix4(m)];
      for (let k = 0; k + 1 < cuts.length; k++) out.line(cuts[k], cuts[k + 1], plain ?? (on || given ? base : kind === 'WIRE' ? line : set[0]), i, kind === 'STICK' ? 4 : 1);
      if (kind === 'STICK' && !editing) for (const p of [cuts[0], cuts.at(-1)]) out.dot(p, plain ?? ink.fill, false);
    } else octahedron(out, m, l, ink, i, full);
    const ends = [v(0, 0, 0).applyMatrix4(m), v(0, l, 0).applyMatrix4(m)];
    if (editing) {
      const held = isHeld(b);
      if (!held) out.dot(ends[0], headOn(b) ? (act ? PLAIN.EDIT[2] : PLAIN.EDIT[1]) : [0.05, 0.05, 0.05], headOn(b));
      out.dot(ends[1], tailOn(b) ? (act ? PLAIN.EDIT[2] : PLAIN.EDIT[1]) : [0.05, 0.05, 0.05], tailOn(b));
    }
    // From a bone that only follows its parent, to that parent.
    if (picking && b.parent != null && arm.bones[b.parent] && !isHeld(b) && boneVisible(arm, b.parent, editing ? 'EDIT' : 'POSE', shown)) {
      const p = v(0, arm.relationLine === 'HEAD' ? 0 : boneLength(arm.bones[b.parent]), 0).applyMatrix4(poses[b.parent]);
      if (p.distanceTo(ends[0]) > 1e-5) for (let k = 0; k < 12; k += 2) out.line(p.clone().lerp(ends[0], k / 12), p.clone().lerp(ends[0], (k + 1) / 12), [0.25, 0.25, 0.28], -1);
    }
    // The chain an inverse-kinematics goal pulls.
    if (picking && on && !editing && b.ik) for (const ik of iksOf(b)) {
      const top = chainOf(arm, i, ik).at(-1) ?? i;
      const from = v(0, 0, 0).applyMatrix4(poses[top]);
      for (let k = 0; k < 16; k += 2) out.line(from.clone().lerp(ends[1], k / 16), from.clone().lerp(ends[1], (k + 1) / 16), [0.95, 0.75, 0.15], -1);
    }
    if (arm.showAxes) {
      const spot = v(0, l * (arm.axesPosition ?? 0), 0).applyMatrix4(m);
      for (const [way, color, name] of [[v(1, 0, 0), [0.9, 0.25, 0.3], 'X'], [v(0, 1, 0), [0.45, 0.75, 0.15], 'Y'], [v(0, 0, 1), [0.25, 0.5, 0.9], 'Z']]) {
        const tip = spot.clone().add(way.transformDirection(m).multiplyScalar(l * 0.25));
        out.line(spot, tip, plain ?? color, -1);
        out.labels.push({ text: name, at: tip.toArray(), color, small: true });
      }
    }
    if (arm.showNames) out.labels.push({ text: b.name, at: ends[0].clone().lerp(ends[1], 0.5).toArray(), color: on ? base : [0.9, 0.9, 0.92], owner: i });
  });
  return out;
}
/** The lines alone, as points two by two: what an armature looks like among other objects. */
export function boneLines(arm, posed, shapeOf) {
  const { lines } = drawBones(arm, { posed, shapeOf, solid: false, plain: [0, 0, 0] });
  const out = [];
  for (let k = 0; k < lines.length; k += 3) out.push([lines[k], lines[k + 1], lines[k + 2]]);
  return out;
}
