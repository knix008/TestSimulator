// Robots kept as a general serial chain (read from a robot description file, URDF): the chain data a robot object
// keeps in its Chain property, the kinematic robot made from it (robot-kin.js chain form) and what such a robot
// shows — the links' own visual shapes (boxes, cylinders, spheres and meshes) placed by the joint frames, or plain
// rods between the joints when the file has no visuals.
//
// Chain data: { name, joints: [{ name, type, origin (4 × 4, mm), axis, min, max, parent, child }], tail (4 × 4),
// links: [{ name, joint (0 = the base, k = after joint k), offset (4 × 4), visuals: [{ origin (4 × 4), shape:
// { type: 'box', size } | { type: 'cylinder', radius, length } | { type: 'sphere', radius } | { type: 'mesh', file,
// data (packed mesh, mm, in the visual's frame) }, color: [r, g, b] }] }], urdf (the joints and links as read, for
// writing the file back) }.
import { boxMesh, cylinderMesh, sphereMesh, concatMeshes, transformMesh, unpackMesh } from './mesh-kit.js';
import { frames, identity, mul, position } from './robot-kin.js';

/** The kinematic robot (robot-kin.js chain form) of chain data, or null when it has no moving joints. */
export function chainRobot(chain) {
  const joints = chain?.joints ?? [];
  if (!joints.length) return null;
  return {
    chain: joints.map((j) => ({ type: j.type, origin: j.origin, axis: j.axis })),
    tail: chain.tail ?? identity(),
    min: joints.map((j) => Number(j.min)),
    max: joints.map((j) => Number(j.max)),
    offset: joints.map(() => 0),
  };
}

const unpacked = new WeakMap();

/** The visuals of chain data as meshes in their link frames (unpacked once per chain object). */
function visualMeshes(chain) {
  let list = unpacked.get(chain);
  if (list) return list;
  list = [];
  for (const link of chain.links ?? []) {
    for (const v of link.visuals ?? []) {
      const s = v.shape ?? {};
      let m = null;
      if (s.type === 'box') { const [l, w, h] = s.size; m = transformMesh(boxMesh(l, w, h), [1, 0, 0, -l / 2, 0, 1, 0, -w / 2, 0, 0, 1, -h / 2, 0, 0, 0, 1]); }
      else if (s.type === 'cylinder') m = transformMesh(cylinderMesh(s.radius, s.length, 32), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -s.length / 2, 0, 0, 0, 1]);
      else if (s.type === 'sphere') m = sphereMesh(s.radius, 24);
      else if (s.type === 'mesh' && s.data) m = unpackMesh(s.data);
      if (!m || !m.triangles.length) continue;
      list.push({ link, mesh: transformMesh(m, v.origin ?? identity()), color: v.color ?? null });
    }
  }
  unpacked.set(chain, list);
  return list;
}

function painted(m, color) {
  const C = new Float32Array(m.vertices.length);
  for (let i = 0; i < C.length; i += 3) { C[i] = color[0]; C[i + 1] = color[1]; C[i + 2] = color[2]; }
  return { ...m, colors: C };
}

/** A cylinder mesh between two points. */
function rod(p, q, r) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; const len = Math.hypot(...d);
  if (len < 1e-6) return null;
  const z = d.map((v) => v / len);
  const h = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let x = [h[1] * z[2] - h[2] * z[1], h[2] * z[0] - h[0] * z[2], h[0] * z[1] - h[1] * z[0]]; const lx = Math.hypot(...x); x = x.map((v) => v / lx);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return transformMesh(cylinderMesh(r, len, 20), [x[0], y[0], z[0], p[0], x[1], y[1], z[1], p[1], x[2], y[2], z[2], p[2], 0, 0, 0, 1]);
}

const LINK_COLORS = [[0.95, 0.55, 0.1], [0.82, 0.84, 0.88], [0.25, 0.45, 0.85], [0.3, 0.32, 0.36]];

/**
 * What a chain robot shows at joints q: { mesh, F (the frames), tcp }. Links are drawn from their visuals; a robot
 * without any is drawn as rods from joint to joint.
 */
export function chainMesh(chain, robot, q, { base = identity(), tcp = 0, linkRadius = 0 } = {}) {
  const F = frames(robot, q, { base, tcp });
  const visuals = visualMeshes(chain);
  const parts = [];
  if (visuals.length) {
    const linkIndex = new Map((chain.links ?? []).map((l, i) => [l, i]));
    for (const v of visuals) {
      const at = mul(F[Math.max(0, Math.min(F.length - 2, v.link.joint ?? 0))], v.link.offset ?? identity());
      parts.push(painted(transformMesh(v.mesh, at), v.color ?? LINK_COLORS[(linkIndex.get(v.link) ?? 0) % LINK_COLORS.length]));
    }
  } else {
    const pts = [position(base), ...F.slice(1).map(position)];
    const reach = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1], p[2] - pts[i][2]), 0);
    const r = linkRadius > 0 ? linkRadius : Math.max(4, reach * 0.03);
    for (let i = 0; i + 1 < pts.length; i++) { const m = rod(pts[i], pts[i + 1], r * (i ? 0.7 : 1.2)); if (m) parts.push(painted(m, LINK_COLORS[i % 2])); }
    for (let i = 1; i < F.length - 1; i++) {
      const o = position(F[i]); const a = robot.chain[i - 1].axis ?? [0, 0, 1];
      const z = [0, 1, 2].map((k) => F[i][k * 4] * a[0] + F[i][k * 4 + 1] * a[1] + F[i][k * 4 + 2] * a[2]);
      const m = rod(o.map((v, k) => v - z[k] * r), o.map((v, k) => v + z[k] * r), r * 1.1);
      if (m) parts.push(painted(m, LINK_COLORS[3]));
    }
  }
  return { mesh: concatMeshes(parts.filter(Boolean)), F, tcp: F.at(-1) };
}
