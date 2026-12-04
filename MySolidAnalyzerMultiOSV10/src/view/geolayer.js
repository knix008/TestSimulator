// The exact shape of the bodies in the 3D view (the solver's display surface, crates/sim-core/src/display.rs):
// smooth triangles with the primitives' normals and the shape's real edges, one object per body. Each
// display vertex knows the three analysis-mesh corner nodes it sits between (and their weights), so
// picked faces, condition colours, result contours and deformations show on the smooth shape instead of
// the faceted mesh. The mesh itself shows only in the mesh and wireframe styles.
import * as THREE from 'three';

const CREASE = Math.cos((30 * Math.PI) / 180);

export class GeoLayer {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'geometry';
    parent.add(this.group);
    this.bodies = [];
  }

  get available() { return this.bodies.length > 0; }

  dispose() {
    for (const b of this.bodies) { this.group.remove(b.object); b.mesh.geometry.dispose(); b.mesh.material.dispose(); b.edges.geometry.dispose(); b.edges.material.dispose(); }
    this.bodies = [];
  }

  /** display: [{ body, positions, normals, edges, nodes, weights, triFace }] from the mesh description. */
  build(display) {
    this.dispose();
    for (const d of display ?? []) {
      if (!d?.positions?.length) continue;
      const g = new THREE.BufferGeometry();
      const base = new Float32Array(d.positions);
      g.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(d.normals), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(base.length).fill(0.7), 3));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      const eg = new THREE.BufferGeometry();
      const edgeBase = new Float32Array(d.edges ?? []);
      eg.setAttribute('position', new THREE.BufferAttribute(edgeBase.slice(), 3));
      const edges = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x1b1f24, transparent: true, opacity: 0.85 }));
      const object = new THREE.Group();
      object.add(mesh, edges);
      object.userData.body = d.body;
      this.group.add(object);
      const b = { id: d.body, object, mesh, edges, base, baseNormals: new Float32Array(d.normals), edgeBase, nodes: d.nodes, weights: d.weights, triFace: d.triFace, edgeMap: null, smooth: null };
      mesh.userData.geoBody = b;
      this.bodies.push(b);
    }
  }

  /** Style of the shapes; `only`: bodies shown even when the mesh is (beams have no mesh surface). */
  setStyle(style, show, only = null) {
    this.group.visible = (show || Boolean(only?.size)) && this.available;
    this.styleShow = show;
    this.styleOnly = only;
    this.applyVisibility();
    for (const b of this.bodies) {
      b.edges.visible = style === 'shadedEdges' || style === 'translucent';
      const m = b.mesh.material;
      m.transparent = style === 'translucent';
      m.opacity = style === 'translucent' ? 0.35 : 1;
      m.depthWrite = style !== 'translucent';
      m.needsUpdate = true;
    }
  }

  get visible() { return this.group.visible && this.available; }

  /** A body shows when the style shows shapes (or it has no mesh surface) and it is not hidden. */
  applyVisibility() {
    const hidden = this.hidden ?? new Set();
    for (const b of this.bodies) b.object.visible = !hidden.has(b.id) && (this.styleShow !== false || Boolean(this.styleOnly?.has(b.id)));
  }

  /** Value at a display vertex from per-node values. */
  static at(b, values, i) {
    const n = b.nodes; const w = b.weights;
    return w[3 * i] * values[n[3 * i]] + w[3 * i + 1] * values[n[3 * i + 1]] + w[3 * i + 2] * values[n[3 * i + 2]];
  }

  /** Colours: body colours or the contour, then condition colours, hover; hidden bodies vanish. */
  paint({ faceColors, hover, hidden, contour, bodyColor, mapColor, bcColors }) {
    const c = new THREE.Color();
    const tint = new THREE.Color();
    const hoverColor = new THREE.Color(bcColors.hover);
    const values = contour?.nodeValues;
    this.hidden = hidden;
    this.applyVisibility();
    for (const b of this.bodies) {
      const col = b.mesh.geometry.getAttribute('color');
      const nt = b.triFace.length;
      const own = bodyColor.get(b.id) ?? new THREE.Color('#9aa4b1');
      for (let t = 0; t < nt; t++) {
        const f = b.triFace[t];
        const fc = faceColors.get(f);
        if (fc) tint.set(bcColors[fc] ?? fc);
        for (let k = 0; k < 3; k++) {
          const i = 3 * t + k;
          const v = values ? GeoLayer.at(b, values, i) : NaN;
          if (Number.isFinite(v)) mapColor(contour.norm(v), contour.colormap, contour.bands, c);
          else c.copy(own);
          if (fc) c.lerp(tint, values ? 0.55 : 0.85);
          if (f === hover && !values) c.lerp(hoverColor, 0.6);
          col.setXYZ(i, c.r, c.g, c.b);
        }
      }
      col.needsUpdate = true;
    }
  }

  /** Corners sharing a position and a smooth normal (for normals of the deformed shape), made once. */
  static smoothGroups(b) {
    if (b.smooth) return b.smooth;
    const p = b.base; const n = b.baseNormals;
    const nv = p.length / 3;
    const byPos = new Map();
    for (let i = 0; i < nv; i++) {
      const key = `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;
      let l = byPos.get(key);
      if (!l) byPos.set(key, (l = []));
      l.push(i);
    }
    // For every corner: the corners at the same place whose normal is within the crease angle.
    const start = new Uint32Array(nv + 1);
    const list = [];
    for (let i = 0; i < nv; i++) {
      start[i] = list.length;
      const key = `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;
      for (const j of byPos.get(key)) if (n[3 * i] * n[3 * j] + n[3 * i + 1] * n[3 * j + 1] + n[3 * i + 2] * n[3 * j + 2] >= CREASE) list.push(j);
    }
    start[nv] = list.length;
    b.smooth = { start, list: Uint32Array.from(list) };
    return b.smooth;
  }

  /** Deformed shape: vector per node (model units), scale s (0: the undeformed shape). */
  deform(vector, s) {
    for (const b of this.bodies) {
      const pos = b.mesh.geometry.getAttribute('position');
      const nrm = b.mesh.geometry.getAttribute('normal');
      if (!vector || !s) {
        pos.array.set(b.base); nrm.array.set(b.baseNormals);
      } else {
        const out = pos.array; const nd = b.nodes; const w = b.weights;
        for (let i = 0; i < b.base.length / 3; i++) {
          for (let c = 0; c < 3; c++) {
            out[3 * i + c] = b.base[3 * i + c] + s * (w[3 * i] * vector[3 * nd[3 * i] + c] + w[3 * i + 1] * vector[3 * nd[3 * i + 1] + c] + w[3 * i + 2] * vector[3 * nd[3 * i + 2] + c]);
          }
        }
        GeoLayer.normals(b, out, nrm.array);
      }
      pos.needsUpdate = true; nrm.needsUpdate = true;
      b.mesh.geometry.computeBoundingSphere();
      // Edges: each end at the nearest display vertex's motion (edges lie on the surface).
      const e = b.edges.geometry.getAttribute('position');
      if (!vector || !s) e.array.set(b.edgeBase);
      else {
        const map = GeoLayer.edgeMap(b);
        for (let i = 0; i < map.length; i++) { const v = map[i]; for (let c = 0; c < 3; c++) e.array[3 * i + c] = b.edgeBase[3 * i + c] + (pos.array[3 * v + c] - b.base[3 * v + c]); }
      }
      e.needsUpdate = true;
    }
  }

  /** Nearest display vertex of every edge end (by a grid over the vertices), made once. */
  static edgeMap(b) {
    if (b.edgeMap) return b.edgeMap;
    const p = b.base; const nv = p.length / 3;
    let lo = [Infinity, Infinity, Infinity]; let hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[3 * i + k]); hi[k] = Math.max(hi[k], p[3 * i + k]); }
    const cell = Math.max(1e-9, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 64);
    const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    const grid = new Map();
    for (let i = 0; i < nv; i++) { const k = key(p[3 * i], p[3 * i + 1], p[3 * i + 2]); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(i); }
    const e = b.edgeBase; const ne = e.length / 3;
    const map = new Uint32Array(ne);
    for (let j = 0; j < ne; j++) {
      const [x, y, z] = [e[3 * j], e[3 * j + 1], e[3 * j + 2]];
      const [cx, cy, cz] = [Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell)];
      let best = 0; let bd = Infinity;
      for (let r = 0; r < 64 && bd === Infinity; r++) {
        for (let a = -r; a <= r; a++) for (let bb = -r; bb <= r; bb++) for (let cc = -r; cc <= r; cc++) {
          if (Math.max(Math.abs(a), Math.abs(bb), Math.abs(cc)) !== r) continue;
          for (const i of grid.get(`${cx + a},${cy + bb},${cz + cc}`) ?? []) {
            const d = (p[3 * i] - x) ** 2 + (p[3 * i + 1] - y) ** 2 + (p[3 * i + 2] - z) ** 2;
            if (d < bd) { bd = d; best = i; }
          }
        }
      }
      map[j] = best;
    }
    b.edgeMap = map;
    return map;
  }

  /** Normals of a deformed shape: triangle normals averaged over each corner's smooth group. */
  static normals(b, pos, out) {
    const nt = pos.length / 9;
    const tn = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const o = 9 * t;
      const ux = pos[o + 3] - pos[o]; const uy = pos[o + 4] - pos[o + 1]; const uz = pos[o + 5] - pos[o + 2];
      const vx = pos[o + 6] - pos[o]; const vy = pos[o + 7] - pos[o + 1]; const vz = pos[o + 8] - pos[o + 2];
      let x = uy * vz - uz * vy; let y = uz * vx - ux * vz; let z = ux * vy - uy * vx;
      // Keep the side of the display normal (triangle winding is not relied on).
      const n0 = b.baseNormals;
      if (x * (n0[o] + n0[o + 3] + n0[o + 6]) + y * (n0[o + 1] + n0[o + 4] + n0[o + 7]) + z * (n0[o + 2] + n0[o + 5] + n0[o + 8]) < 0) { x = -x; y = -y; z = -z; }
      tn[3 * t] = x; tn[3 * t + 1] = y; tn[3 * t + 2] = z;
    }
    const { start, list } = GeoLayer.smoothGroups(b);
    const nv = pos.length / 3;
    for (let i = 0; i < nv; i++) {
      let x = 0; let y = 0; let z = 0;
      for (let k = start[i]; k < start[i + 1]; k++) { const t = (list[k] / 3) | 0; x += tn[3 * t]; y += tn[3 * t + 1]; z += tn[3 * t + 2]; }
      const l = Math.hypot(x, y, z) || 1;
      out[3 * i] = x / l; out[3 * i + 1] = y / l; out[3 * i + 2] = z / l;
    }
  }

  /** The face (and body, value) under a ray. */
  pick(ray, contour) {
    if (!this.visible) return null;
    const hits = ray.intersectObjects(this.bodies.filter((b) => b.object.visible).map((b) => b.mesh), false);
    const h = hits[0];
    if (!h) return null;
    const b = h.object.userData.geoBody;
    const t = h.faceIndex;
    let value = null;
    if (contour?.nodeValues) {
      const pa = b.mesh.geometry.getAttribute('position');
      const a = new THREE.Vector3().fromBufferAttribute(pa, 3 * t);
      const bb = new THREE.Vector3().fromBufferAttribute(pa, 3 * t + 1);
      const c = new THREE.Vector3().fromBufferAttribute(pa, 3 * t + 2);
      const bary = new THREE.Vector3();
      const local = b.object.worldToLocal(h.point.clone());
      THREE.Triangle.getBarycoord(local, a, bb, c, bary);
      const v = contour.nodeValues;
      value = bary.x * GeoLayer.at(b, v, 3 * t) + bary.y * GeoLayer.at(b, v, 3 * t + 1) + bary.z * GeoLayer.at(b, v, 3 * t + 2);
    }
    return { face: b.triFace[t], body: b.id, point: h.point.toArray(), value };
  }

  /** While a body is dragged: its whole shape follows (offset in model units); null puts all back. */
  offsetBody(id, d) {
    for (const b of this.bodies) {
      if (d && b.id === id) b.object.position.set(d[0], d[1], d[2]);
      else b.object.position.set(0, 0, 0);
    }
  }

  setClipping(planes) {
    for (const b of this.bodies) for (const m of [b.mesh.material, b.edges.material]) { m.clippingPlanes = planes; m.needsUpdate = true; }
  }

  /** The undeformed edges (for the outline under a deformed shape). */
  baseEdges() {
    const parts = this.bodies.map((b) => b.edgeBase);
    const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
