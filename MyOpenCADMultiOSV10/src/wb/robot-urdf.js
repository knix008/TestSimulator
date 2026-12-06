// Robot description files (URDF) in the robot workbench: reading one into a robot object (links, joints — revolute,
// continuous, prismatic and fixed — with their origins (xyz, rpy), axes and limits, and the links' visual shapes:
// boxes, cylinders, spheres and STL / OBJ / DAE meshes given with the file or in a ZIP), and writing a robot back
// as one. URDF is a tree; the robot keeps its longest chain of moving joints (robot-chain.js), fixed joints folded
// into the next origin, side branches carried rigidly. URDF lengths are metres and angles radians; here mm and °.
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { packMesh } from './mesh-kit.js';
import { readObj } from '../cad/mesh-formats.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { identity, mul, poseMatrix, eulerOf, position, jointMotion } from './robot-kin.js';
import { robotOf, currentRobot } from './robot.js';

const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const R2D = 180 / Math.PI;
const nums = (s, n, d = 0) => { const v = String(s ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number); return Array.from({ length: n }, (_, i) => (Number.isFinite(v[i]) ? v[i] : d)); };

// ───────────────────────── a small XML reader (no DTD, no namespaces)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));
const encodeXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** XML text → { name, attrs, children, text } (names without their namespace prefix). */
export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(String(text)))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeXml(a[2] ?? a[3] ?? '');
      const node = { name: m[3].replace(/^[\w-]+:/, ''), attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] != null) top.text += decodeXml(m[6]);
  }
  return root;
}
const kid = (n, name) => n?.children.find((c) => c.name === name) ?? null;
const kids = (n, name) => n?.children.filter((c) => c.name === name) ?? [];
const deep = (n, name, out = []) => { for (const c of n?.children ?? []) { if (c.name === name) out.push(c); deep(c, name, out); } return out; };

// ───────────────────────── reading a URDF

/** An <origin> as { xyz (m), rpy (rad) }. */
const originOf = (n) => ({ xyz: nums(kid(n, 'origin')?.attrs.xyz, 3), rpy: nums(kid(n, 'origin')?.attrs.rpy, 3) });
/** An origin as a 4 × 4 pose in mm (URDF rpy: R = Rz(yaw) · Ry(pitch) · Rx(roll), the fixed-axis convention of poseMatrix). */
export const originMatrix = (o) => poseMatrix(o.xyz.map((v) => v * 1000), o.rpy.map((v) => v * R2D));

/**
 * The robot model of a URDF text: { name, links: [{ name, visuals: [{ origin, geometry, color }] }], joints: [{ name,
 * type, parent, child, origin, axis, lower, upper }] } (metres and radians, as in the file).
 */
export function parseUrdf(text) {
  const robot = deep(parseXml(text), 'robot')[0];
  if (!robot) throw new Error('not a URDF file: no <robot> element');
  const colors = new Map();
  const colorOf = (mat) => {
    if (!mat) return null;
    const c = kid(mat, 'color')?.attrs.rgba;
    if (c) { const v = nums(c, 4, 1); if (mat.attrs.name) colors.set(mat.attrs.name, v); return v.slice(0, 3); }
    return colors.get(mat.attrs.name)?.slice(0, 3) ?? null;
  };
  for (const m of kids(robot, 'material')) colorOf(m);
  const geometryOf = (g) => {
    const box = kid(g, 'box'); const cyl = kid(g, 'cylinder'); const sph = kid(g, 'sphere'); const mesh = kid(g, 'mesh');
    if (box) return { type: 'box', size: nums(box.attrs.size, 3) };
    if (cyl) return { type: 'cylinder', radius: Number(cyl.attrs.radius) || 0, length: Number(cyl.attrs.length) || 0 };
    if (sph) return { type: 'sphere', radius: Number(sph.attrs.radius) || 0 };
    if (mesh) return { type: 'mesh', filename: mesh.attrs.filename ?? '', scale: nums(mesh.attrs.scale ?? '1 1 1', 3, 1) };
    return null;
  };
  const links = kids(robot, 'link').map((l) => ({
    name: l.attrs.name,
    visuals: kids(l, 'visual').map((v) => ({ origin: originOf(v), geometry: geometryOf(kid(v, 'geometry')), color: colorOf(kid(v, 'material')) })).filter((v) => v.geometry),
  }));
  const joints = kids(robot, 'joint').map((j) => {
    const lim = kid(j, 'limit');
    return {
      name: j.attrs.name, type: j.attrs.type ?? 'fixed', parent: kid(j, 'parent')?.attrs.link, child: kid(j, 'child')?.attrs.link,
      origin: originOf(j), axis: nums(kid(j, 'axis')?.attrs.xyz ?? '1 0 0', 3),
      lower: lim && lim.attrs.lower != null ? Number(lim.attrs.lower) : null, upper: lim && lim.attrs.upper != null ? Number(lim.attrs.upper) : null,
    };
  });
  return { name: robot.attrs.name ?? 'robot', links, joints };
}

const MOVING = new Set(['revolute', 'continuous', 'prismatic']);
const unit3 = (v) => { const l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : [0, 0, 1]; };

/**
 * The chain data of a URDF model (robot-chain.js): the root link, the longest path of moving joints down the tree,
 * fixed joints folded into the next origin (or the tail), links off the path carried rigidly by the link they hang
 * from (their moving joints held at zero). `meshes`: (filename) → { vertices, triangles } (mm) or null. Returns
 * { chain, missing (mesh files not given), warnings }.
 */
export function buildChain(model, meshes = () => null) {
  const warnings = []; const missing = [];
  const childOf = new Set(model.joints.map((j) => j.child));
  const roots = model.links.filter((l) => !childOf.has(l.name));
  if (roots.length !== 1) throw new Error(roots.length ? `the file has ${roots.length} root links; one is needed` : 'the links form a loop');
  const byParent = new Map();
  for (const j of model.joints) (byParent.get(j.parent) ?? byParent.set(j.parent, []).get(j.parent)).push(j);
  for (const j of model.joints) if (!MOVING.has(j.type) && j.type !== 'fixed') warnings.push(`joint ${j.name}: ${j.type} is held fixed`);
  // The path with the most moving joints from the root (the first such branch on a tie).
  const best = (link) => {
    let out = { count: 0, joints: [] };
    for (const j of byParent.get(link) ?? []) {
      const sub = best(j.child);
      const count = sub.count + (MOVING.has(j.type) ? 1 : 0);
      if (count > out.count || !out.joints.length) out = { count, joints: [j, ...sub.joints] };
    }
    return out;
  };
  const path = best(roots[0].name).joints;
  const joints = []; const links = []; const placed = new Map();
  let acc = identity(); let k = 0;
  const linkByName = new Map(model.links.map((l) => [l.name, l]));
  const visualsOf = (link) => (link?.visuals ?? []).map((v) => {
    const g = v.geometry; let shape = null;
    if (g.type === 'box') shape = { type: 'box', size: g.size.map((x) => x * 1000) };
    else if (g.type === 'cylinder') shape = { type: 'cylinder', radius: g.radius * 1000, length: g.length * 1000 };
    else if (g.type === 'sphere') shape = { type: 'sphere', radius: g.radius * 1000 };
    else if (g.type === 'mesh') {
      const m = meshes(g.filename);
      if (!m) { missing.push(g.filename); return null; }
      const V = Float32Array.from(m.vertices, (x, i) => x * 1000 * g.scale[i % 3]);
      shape = { type: 'mesh', file: g.filename, data: packMesh({ vertices: V, triangles: m.triangles }) };
    }
    return shape ? { origin: originMatrix(v.origin), shape, color: v.color } : null;
  }).filter(Boolean);
  const place = (name, joint, offset) => { placed.set(name, { joint, offset }); links.push({ name, joint, offset, visuals: visualsOf(linkByName.get(name)) }); };
  place(roots[0].name, 0, identity());
  for (const j of path) {
    if (MOVING.has(j.type)) {
      const prismatic = j.type === 'prismatic';
      const lo = j.type === 'continuous' || j.lower == null ? (prismatic ? -1000 : -360) : prismatic ? j.lower * 1000 : j.lower * R2D;
      const hi = j.type === 'continuous' || j.upper == null ? (prismatic ? 1000 : 360) : prismatic ? j.upper * 1000 : j.upper * R2D;
      joints.push({ name: j.name, type: j.type, origin: mul(acc, originMatrix(j.origin)), axis: unit3(j.axis), min: Math.min(lo, hi), max: Math.max(lo, hi), parent: j.parent, child: j.child });
      k += 1; acc = identity();
    } else acc = mul(acc, originMatrix(j.origin));
    place(j.child, k, acc);
  }
  // Links off the path: carried by the link they hang from.
  const onPath = new Set(path.map((j) => j.name));
  const hang = (parent) => {
    for (const j of byParent.get(parent) ?? []) {
      if (onPath.has(j.name) || placed.has(j.child)) continue;
      const p = placed.get(parent);
      place(j.child, p.joint, mul(mul(p.offset, originMatrix(j.origin)), MOVING.has(j.type) ? jointMotion({ type: j.type, axis: unit3(j.axis) }, 0) : identity()));
      hang(j.child);
    }
  };
  for (const name of [...placed.keys()]) hang(name);
  if (!joints.length) throw new Error('the robot has no moving joints');
  return { chain: { name: model.name, joints, tail: acc, links, urdf: model }, missing: [...new Set(missing)], warnings };
}

// ───────────────────────── mesh files

/** STL (binary or ASCII) → { vertices, triangles } (file units). */
export function readStlMesh(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  const binary = bytes.length >= 84 && (84 + dv.getUint32(80, true) * 50 === bytes.length || !(head.startsWith('solid') && /facet/.test(head)));
  let V;
  if (binary) {
    const count = Math.min(dv.getUint32(80, true), Math.floor((bytes.length - 84) / 50));
    V = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) for (let i = 0; i < 9; i++) V[t * 9 + i] = dv.getFloat32(84 + t * 50 + 12 + 4 * i, true);
  } else {
    const out = [];
    for (const m of new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) out.push(Number(m[1]), Number(m[2]), Number(m[3]));
    V = Float32Array.from(out.slice(0, out.length - (out.length % 9)));
  }
  return { vertices: V, triangles: Uint32Array.from({ length: V.length / 3 }, (_, i) => i) };
}

/** OBJ → one mesh (file units). */
function readObjMesh(bytes) {
  const V = []; const Tr = [];
  for (const o of readObj(new TextDecoder().decode(bytes))) { const base = V.length / 3; for (const v of o.verts) V.push(...v); for (const t of o.tris) Tr.push(t[0] + base, t[1] + base, t[2] + base); }
  return { vertices: Float32Array.from(V), triangles: Uint32Array.from(Tr) };
}

/** COLLADA (DAE) → one mesh in metres (its <unit>; Y-up files turned Z-up; scene node transforms applied). */
export function readDaeMesh(bytes) {
  const doc = parseXml(new TextDecoder().decode(bytes));
  const unit = Number(deep(doc, 'unit')[0]?.attrs.meter) || 1;
  const yUp = /Y_UP/i.test(deep(doc, 'up_axis')[0]?.text ?? '');
  const sources = new Map(deep(doc, 'source').map((s) => [s.attrs.id, { data: nums(kid(s, 'float_array')?.text, Number(kid(s, 'float_array')?.attrs.count) || 0), stride: Number(kid(kid(s, 'technique_common'), 'accessor')?.attrs.stride) || 3 }]));
  const geometries = new Map();
  for (const g of deep(doc, 'geometry')) {
    const mesh = kid(g, 'mesh'); if (!mesh) continue;
    const vertsNode = kid(mesh, 'vertices');
    const posId = kids(vertsNode, 'input').find((i) => i.attrs.semantic === 'POSITION')?.attrs.source?.slice(1);
    const pos = sources.get(posId); if (!pos) continue;
    const tris = [];
    for (const prim of [...kids(mesh, 'triangles'), ...kids(mesh, 'polylist'), ...kids(mesh, 'polygons')]) {
      const inputs = kids(prim, 'input');
      const stride = Math.max(...inputs.map((i) => Number(i.attrs.offset) || 0)) + 1;
      const vOff = Number(inputs.find((i) => i.attrs.semantic === 'VERTEX')?.attrs.offset) || 0;
      const polys = prim.name === 'polygons' ? kids(prim, 'p').map((p) => nums(p.text, p.text.trim().split(/\s+/).length)) : [nums(kid(prim, 'p')?.text, (kid(prim, 'p')?.text ?? '').trim().split(/\s+/).filter(Boolean).length)];
      const counts = prim.name === 'polylist' ? nums(kid(prim, 'vcount')?.text, Number(prim.attrs.count) || 0) : null;
      for (const p of polys) {
        const idx = []; for (let i = vOff; i < p.length; i += stride) idx.push(p[i]);
        if (prim.name === 'triangles') { for (let i = 0; i + 2 < idx.length; i += 3) tris.push(idx[i], idx[i + 1], idx[i + 2]); continue; }
        const sizes = counts ?? [idx.length];
        let at = 0;
        for (const c of sizes) { for (let i = 1; i + 1 < c; i++) tris.push(idx[at], idx[at + i], idx[at + i + 1]); at += c; }
      }
    }
    const V = []; for (let i = 0; i + 2 < pos.data.length; i += pos.stride) V.push(pos.data[i], pos.data[i + 1], pos.data[i + 2]);
    geometries.set(g.attrs.id, { V, tris });
  }
  // Scene nodes: instance_geometry under transforms.
  const placedMeshes = [];
  const nodeMatrix = (n) => {
    let M = identity();
    for (const c of n.children) {
      if (c.name === 'matrix') M = mul(M, nums(c.text, 16));
      else if (c.name === 'translate') { const t = nums(c.text, 3); M = mul(M, [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2], 0, 0, 0, 1]); }
      else if (c.name === 'scale') { const s = nums(c.text, 3, 1); M = mul(M, [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]); }
      else if (c.name === 'rotate') { const r = nums(c.text, 4); M = mul(M, jointMotion({ type: 'revolute', axis: unit3(r.slice(0, 3)) }, r[3])); }
    }
    return M;
  };
  const walk = (n, M) => {
    const here = mul(M, nodeMatrix(n));
    for (const ig of kids(n, 'instance_geometry')) { const g = geometries.get(ig.attrs.url?.slice(1)); if (g) placedMeshes.push({ g, M: here }); }
    for (const c of kids(n, 'node')) walk(c, here);
  };
  const scene = deep(doc, 'visual_scene')[0];
  if (scene) for (const n of kids(scene, 'node')) walk(n, identity());
  if (!placedMeshes.length) for (const g of geometries.values()) placedMeshes.push({ g, M: identity() });
  const up = yUp ? [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1] : identity();
  const V = []; const Tr = [];
  for (const { g, M } of placedMeshes) {
    const A = mul(up, M); const base = V.length / 3;
    for (let i = 0; i < g.V.length; i += 3) { const [x, y, z] = [g.V[i], g.V[i + 1], g.V[i + 2]]; V.push((A[0] * x + A[1] * y + A[2] * z + A[3]) * unit, (A[4] * x + A[5] * y + A[6] * z + A[7]) * unit, (A[8] * x + A[9] * y + A[10] * z + A[11]) * unit); }
    for (const t of g.tris) Tr.push(t + base);
  }
  return { vertices: Float32Array.from(V), triangles: Uint32Array.from(Tr) };
}

/** A mesh file's triangles by its extension (STL, OBJ, DAE), in the file's units (DAE: metres). */
export function readMeshFile(name, bytes) {
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'stl') return readStlMesh(bytes);
  if (ext === 'obj') return readObjMesh(bytes);
  if (ext === 'dae') return readDaeMesh(bytes);
  throw new Error(`mesh format .${ext} is not read`);
}

const baseName = (p) => String(p ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase();

/**
 * Reads picked files — a URDF (.urdf, or .xml with a <robot>), mesh files, ZIP archives holding them — into
 * { model, chain, missing, warnings, urdfName }.
 */
export function readUrdfFiles(files) {
  const all = [];
  for (const f of files) {
    const bytes = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes ?? []);
    if (/\.zip$/i.test(f.name)) { for (const [name, data] of Object.entries(unzipSync(bytes))) if (!name.endsWith('/')) all.push({ name, bytes: data }); } else all.push({ name: f.name, bytes });
  }
  const dec = (b) => new TextDecoder().decode(b);
  const urdf = all.find((f) => /\.urdf$/i.test(f.name)) ?? all.find((f) => /\.xml$/i.test(f.name) && /<robot[\s>]/.test(dec(f.bytes)));
  if (!urdf) throw new Error('no URDF file among the picked files');
  const byName = new Map(all.map((f) => [baseName(f.name), f]));
  const model = parseUrdf(dec(urdf.bytes));
  const cache = new Map();
  const meshes = (filename) => {
    const f = byName.get(baseName(filename));
    if (!f) return null;
    if (!cache.has(f.name)) cache.set(f.name, readMeshFile(f.name, f.bytes));
    return cache.get(f.name);
  };
  const { chain, missing, warnings } = buildChain(model, meshes);
  return { model, chain, missing, warnings, urdfName: urdf.name };
}

/** Makes a robot object of chain data (one undo step); joints at zero (inside their limits). Returns its name. */
export function addUrdfRobot(doc, chain, { label = null } = {}) {
  let name;
  doc.transact('rob.importUrdf', () => {
    const q = chain.joints.map((j) => Math.min(j.max, Math.max(j.min, 0)));
    const props = { Preset: 'urdf', Chain: chain, ToolLength: 0, J1: 0, J2: 0, J3: 0, J4: 0, J5: 0, J6: 0, ExtraJoints: q.slice(6), MinLimits: [], MaxLimits: [] };
    q.slice(0, 6).forEach((v, i) => { props[`J${i + 1}`] = v; });
    name = doc.addObject('rob.robot', { label: doc.uniqueLabel(label ?? chain.name ?? 'Robot'), props }).name;
  });
  return name;
}

// ───────────────────────── writing a URDF

const f6 = (v) => { const r = Math.round(v * 1e6) / 1e6; return String(Object.is(r, -0) ? 0 : r); };
const originXml = (M) => { const p = position(M).map((v) => v / 1000); const r = eulerOf(M).map((v) => v / R2D); return `<origin xyz="${p.map(f6).join(' ')}" rpy="${r.map(f6).join(' ')}"/>`; };

/**
 * A URDF text of a robot object. A robot read from a URDF is written from its links and joints as read; a DH arm
 * becomes links base_link, link1 … link6 and tool0 with revolute joints whose origins carry the DH transforms
 * (the joint offsets folded into the next origin), so its forward kinematics is the same.
 */
export function urdfText(props, name = 'robot') {
  const lines = ['<?xml version="1.0"?>', `<!-- written by MyOpenCAD: lengths in metres, angles in radians -->`];
  const chain = props.Preset === 'urdf' ? props.Chain : null;
  if (chain?.urdf) {
    const m = chain.urdf;
    lines.push(`<robot name="${encodeXml(m.name ?? name)}">`);
    const o = (x) => `<origin xyz="${x.xyz.map(f6).join(' ')}" rpy="${x.rpy.map(f6).join(' ')}"/>`;
    for (const l of m.links) {
      lines.push(`  <link name="${encodeXml(l.name)}">`);
      for (const v of l.visuals ?? []) {
        const g = v.geometry;
        const geo = g.type === 'box' ? `<box size="${g.size.map(f6).join(' ')}"/>` : g.type === 'cylinder' ? `<cylinder radius="${f6(g.radius)}" length="${f6(g.length)}"/>` : g.type === 'sphere' ? `<sphere radius="${f6(g.radius)}"/>` : `<mesh filename="${encodeXml(g.filename)}" scale="${g.scale.map(f6).join(' ')}"/>`;
        lines.push(`    <visual>${o(v.origin)}<geometry>${geo}</geometry>${v.color ? `<material name=""><color rgba="${[...v.color, 1].map(f6).join(' ')}"/></material>` : ''}</visual>`);
      }
      lines.push('  </link>');
    }
    for (const j of m.joints) {
      lines.push(`  <joint name="${encodeXml(j.name)}" type="${encodeXml(j.type)}">`, `    <parent link="${encodeXml(j.parent)}"/>`, `    <child link="${encodeXml(j.child)}"/>`, `    ${o(j.origin)}`);
      if (j.type !== 'fixed') lines.push(`    <axis xyz="${j.axis.map(f6).join(' ')}"/>`);
      if ((j.type === 'revolute' || j.type === 'prismatic') && j.lower != null && j.upper != null) lines.push(`    <limit lower="${f6(j.lower)}" upper="${f6(j.upper)}" effort="100" velocity="1"/>`);
      lines.push('  </joint>');
    }
    lines.push('</robot>');
    return lines.join('\n') + '\n';
  }
  const robot = robotOf(props);
  const D = Math.PI / 180;
  const dh = (i) => {
    const ct = Math.cos(robot.offset[i] * D); const st = Math.sin(robot.offset[i] * D); const ca = Math.cos(robot.alpha[i] * D); const sa = Math.sin(robot.alpha[i] * D);
    // Rz(offset) · Tz(d) · Tx(a) · Rx(alpha)
    return [ct, -st * ca, st * sa, robot.a[i] * ct, st, ct * ca, -ct * sa, robot.a[i] * st, 0, sa, ca, robot.d[i], 0, 0, 0, 1];
  };
  lines.push(`<robot name="${encodeXml(name)}">`);
  const names = ['base_link', 'link1', 'link2', 'link3', 'link4', 'link5', 'link6', 'tool0'];
  for (const n of names) lines.push(`  <link name="${n}"/>`);
  for (let i = 0; i < 6; i++) {
    lines.push(`  <joint name="joint${i + 1}" type="revolute">`, `    <parent link="${names[i]}"/>`, `    <child link="${names[i + 1]}"/>`, `    ${originXml(i === 0 ? identity() : dh(i - 1))}`, '    <axis xyz="0 0 1"/>', `    <limit lower="${f6(robot.min[i] * D)}" upper="${f6(robot.max[i] * D)}" effort="100" velocity="1"/>`, '  </joint>');
  }
  const tool = mul(dh(5), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, Number(props.ToolLength) || 0, 0, 0, 0, 1]);
  lines.push('  <joint name="tool_joint" type="fixed">', '    <parent link="link6"/>', '    <child link="tool0"/>', `    ${originXml(tool)}`, '  </joint>', '</robot>');
  return lines.join('\n') + '\n';
}

// ───────────────────────── commands

defineCommand('rob.importUrdf', {
  icon: 'robImportUrdf', ko: 'URDF 로봇 가져오기', en: 'Import URDF robot',
  tipKo: '로봇 설명 파일(URDF)과 그 메시(STL·OBJ·DAE)를 함께 고르거나 ZIP 하나로 골라 로봇을 만듭니다. 관절 사슬로 기구학·역기구학·궤적이 그대로 동작합니다.',
  tipEn: 'Makes a robot from a robot description file (URDF) picked together with its meshes (STL, OBJ, DAE) or as one ZIP. Its joint chain works with the kinematics, inverse kinematics and trajectories.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.urdf,.xml,.zip,.stl,.obj,.dae', multiple: true });
    if (!files?.length) return null;
    let read;
    try { read = readUrdfFiles(files); } catch (error) { app.notify?.('error', T(app, `URDF 를 읽을 수 없습니다: ${error.message}`, `The URDF can not be read: ${error.message}`)); return null; }
    const name = addUrdfRobot(app.doc(), read.chain);
    await app.recompute?.();
    const n = read.chain.joints.length;
    app.report?.(T(app, `${read.urdfName}: 링크 ${read.model.links.length}개, 움직이는 관절 ${n}개`, `${read.urdfName}: ${read.model.links.length} links, ${n} moving joints`), 'log');
    if (read.missing.length) app.notify?.('warning', T(app, `메시 파일이 없어 빠진 모양: ${read.missing.join(', ')} (URDF 와 함께 고르거나 ZIP 에 넣으세요)`, `Shapes left out, their mesh files were not given: ${read.missing.join(', ')} (pick them with the URDF or put them in a ZIP)`));
    for (const w of read.warnings) app.report?.(w, 'warning');
    app.select?.([name]);
    return name;
  },
});

defineCommand('rob.exportUrdf', {
  icon: 'robExportUrdf', ko: 'URDF 로 내보내기', en: 'Export URDF',
  tipKo: '로봇을 로봇 설명 파일(URDF)로 저장합니다. DH 로봇은 같은 정기구학을 갖는 관절 사슬로 씁니다.',
  tipEn: 'Saves the robot as a robot description file (URDF). A DH robot is written as a joint chain with the same forward kinematics.',
  enabled: (app) => Boolean(currentRobot(app)),
  run: async (app) => {
    const doc = app.doc(); const name = currentRobot(app); const o = doc.get(name);
    const text = urdfText(o.props, String(o.label).replace(/[^\w-]+/g, '_') || 'robot');
    return app.saveFile(`${o.label}.urdf`, text, 'application/xml', 'urdf');
  },
});

{
  const wb = extendWorkbench('robot', {});
  const fly = wb?.toolbars.flatMap((t) => t.items).find((it) => it?.flyout?.includes('rob.importProgram'));
  if (fly) for (const id of ['rob.importUrdf', 'rob.exportUrdf']) if (!fly.flyout.includes(id)) fly.flyout.push(id);
  const menu = wb?.menus.find((m) => m.id === 'robot');
  if (menu && !menu.items.includes('rob.importUrdf')) menu.items.splice(menu.items.indexOf('rob.robot') + 1, 0, 'rob.importUrdf', 'rob.exportUrdf');
}

export const ROBOT_URDF_LOADED = true;
