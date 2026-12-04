// STEP (ISO 10303-21, AP203 / AP214 / AP242) solids as triangles: manifold solid B-reps (also with voids),
// faceted B-reps and closed shells of surface models, placed through the assembly structure
// (representation relationships with transformations, mapped items), in millimetres.
// Surfaces: plane, cylinder, cone, sphere, torus, B-spline (rational too), surface of revolution, of linear
// extrusion. Curves: line, circle, ellipse, B-spline (rational too), polyline, trimmed / surface / seam curves.
import { parsePart21, StepError } from './part21.js';
import { add, cross, dist, dot, expandKnots, frame, invertCurve, evalCurve, scale, sub, unit } from './geom.js';
import { edgeParams, sampleCurve, tessellateFace } from './tessellate.js';

export { StepError };

/**
 * Reads a STEP file. Returns { unit: mm per file unit, solids: [{ name, positions: Float64Array (mm, xyz per
 * triangle corner), faces: number of B-rep faces, failed: faces that could not be cut into triangles }], notes }.
 * opts.quality: 'coarse' | 'normal' | 'fine' (chord tolerance and angle).
 */
export function readStep(text, opts = {}) {
  const { data } = parsePart21(text);
  const R = new Reader(data);
  return R.read(opts);
}

/** One curve of a STEP data section (millimetres, radians), for tests. */
export function stepCurve(text, id) {
  const R = new Reader(parsePart21(text).data);
  R.L = 1; R.A = 1;
  return R.curve({ r: id });
}

class Reader {
  constructor(data) {
    this.data = data;
    this.cache = new Map();
    this.notes = [];
  }

  get(ref) {
    const id = typeof ref === 'object' && ref ? ref.r : ref;
    const e = this.data.get(id);
    if (!e) throw new StepError(`cad.missing:#${id}`);
    return e;
  }
  /** An instance's own type and arguments (a complex instance: the part that names the given type). */
  args(e, type = null) {
    if (e.type) return e.args;
    if (type && e.parts[type]) return e.parts[type];
    return null;
  }
  typeOf(e) { return e.type ?? Object.keys(e.parts).join('+'); }
  has(e, type) { return e.type === type || Boolean(e.parts?.[type]); }

  // ───────────────────────── units

  units() {
    let length = 1; let angle = 1;
    for (const e of this.data.values()) {
      if (e.type) continue;
      if (e.parts.LENGTH_UNIT) length = this.lengthUnit(e);
      if (e.parts.PLANE_ANGLE_UNIT) angle = this.angleUnit(e);
    }
    // A conversion-based unit (inch, foot …) is a simple instance referred to by the context.
    for (const e of this.data.values()) {
      if (!e.type && e.parts.GLOBAL_UNIT_ASSIGNED_CONTEXT) {
        for (const u of e.parts.GLOBAL_UNIT_ASSIGNED_CONTEXT[0] ?? []) {
          const ue = this.get(u);
          if (this.has(ue, 'LENGTH_UNIT')) length = this.lengthUnit(ue);
          if (this.has(ue, 'PLANE_ANGLE_UNIT')) angle = this.angleUnit(ue);
        }
      }
    }
    return { length, angle };
  }
  lengthUnit(e) {
    if (e.parts?.SI_UNIT) return { MILLI: 1, CENTI: 10, DECI: 100, KILO: 1e6, MICRO: 1e-3, NANO: 1e-6 }[e.parts.SI_UNIT[0]?.e] ?? 1000;
    const c = e.parts?.CONVERSION_BASED_UNIT;
    if (c) { const m = this.get(c[1]); const a = this.args(m, 'LENGTH_MEASURE_WITH_UNIT') ?? this.args(m, 'MEASURE_WITH_UNIT'); const v = measure(a[0]); return v * this.lengthUnit(this.get(a[1])); }
    return 1;
  }
  angleUnit(e) {
    if (e.parts?.SI_UNIT) return 1;
    const c = e.parts?.CONVERSION_BASED_UNIT;
    if (c) { const m = this.get(c[1]); const a = this.args(m, 'PLANE_ANGLE_MEASURE_WITH_UNIT') ?? this.args(m, 'MEASURE_WITH_UNIT'); return measure(a[0]) * this.angleUnit(this.get(a[1])); }
    return 1;
  }

  // ───────────────────────── geometry

  point(ref) { const a = this.args(this.get(ref), 'CARTESIAN_POINT'); return [0, 1, 2].map((k) => (a[1][k] ?? 0) * this.L); }
  direction(ref) { const e = this.get(ref); const a = this.args(e, 'DIRECTION'); return unit([0, 1, 2].map((k) => a[1][k] ?? 0)); }
  placement(ref) {
    if (ref === null || ref === undefined) return frame([0, 0, 0]);
    const e = this.get(ref);
    const a = this.args(e, 'AXIS2_PLACEMENT_3D') ?? this.args(e, 'AXIS1_PLACEMENT') ?? this.args(e, 'AXIS2_PLACEMENT_2D');
    const o = this.point(a[1]);
    const z = a[2] ? this.direction(a[2]) : [0, 0, 1];
    const x = a[3] ? this.direction(a[3]) : null;
    return frame(o, z, x);
  }

  curve(ref) {
    const id = ref.r;
    const key = `c${id}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const e = this.get(ref);
    let c;
    const T = e.type;
    if (T === 'LINE') {
      const a = e.args;
      const v = this.args(this.get(a[2]), 'VECTOR');
      c = { type: 'line', p: this.point(a[1]), d: scale(this.direction(v[1]), 1) };
    } else if (T === 'CIRCLE') c = { type: 'circle', f: this.placement(e.args[1]), r: measure(e.args[2]) * this.L };
    else if (T === 'ELLIPSE') c = { type: 'ellipse', f: this.placement(e.args[1]), r1: measure(e.args[2]) * this.L, r2: measure(e.args[3]) * this.L };
    else if (T === 'POLYLINE') c = { type: 'polyline', pts: e.args[1].map((p) => this.point(p)) };
    else if (T === 'SURFACE_CURVE' || T === 'SEAM_CURVE' || T === 'INTERSECTION_CURVE' || T === 'BOUNDED_SURFACE_CURVE') c = this.curve(e.args[1]);
    else if (T === 'TRIMMED_CURVE') c = this.curve(e.args[1]); // the vertices of the edge trim it
    else if (T === 'B_SPLINE_CURVE_WITH_KNOTS' || T === 'QUASI_UNIFORM_CURVE' || T === 'UNIFORM_CURVE' || T === 'BEZIER_CURVE') c = this.bsplineCurve(e);
    else if (!T && (e.parts.B_SPLINE_CURVE || e.parts.B_SPLINE_CURVE_WITH_KNOTS)) c = this.bsplineCurve(e);
    else if (T === 'PCURVE') c = this.pcurve(e);
    else if (T === 'OFFSET_CURVE_3D') c = { type: 'offset', c: this.curve(e.args[1]), d: measure(e.args[2]) * this.L, v: this.direction(e.args[4]) };
    else throw new StepError(`cad.unsupportedCurve:${this.typeOf(e)}`);
    this.cache.set(key, c);
    return c;
  }

  /** PCURVE(name, surface, DEFINITIONAL_REPRESENTATION(name, (2D curve, …), context)): the 2D curve read
   * in the file's own numbers (not lengths), scaled per parameter by the surface's kind: lengths on a plane,
   * an angle and a length on a cylinder or cone, angles on a sphere or torus. */
  pcurve(e) {
    const s = this.surface(e.args[1]);
    const rep = this.args(this.get(e.args[2]), 'DEFINITIONAL_REPRESENTATION');
    const item = rep[1][0];
    const L = this.L;
    this.L = 1;
    let c2;
    try { c2 = this.curve(item); } finally { this.L = L; this.cache.delete(`c${item.r}`); }
    const kinds = { plane: [L, L], cylinder: [this.A, L], cone: [this.A, L], sphere: [this.A, this.A], torus: [this.A, this.A] }[s.type] ?? [1, 1];
    return { type: 'pcurve', s, c: c2, fu: kinds[0], fv: kinds[1] };
  }

  bsplineCurve(e) {
    // Simple: (name, degree, points, form, closed, self, mults, knots, spec); complex: B_SPLINE_CURVE(degree, points, …) + WITH_KNOTS(mults, knots, spec) + RATIONAL(weights).
    let deg; let pts; let mults; let knots; let weights = null;
    if (e.type) {
      const a = e.args;
      deg = a[1]; pts = a[2]; mults = a[6]; knots = a[7];
      if (e.type === 'BEZIER_CURVE' || e.type === 'UNIFORM_CURVE' || e.type === 'QUASI_UNIFORM_CURVE') ({ mults, knots } = implicitKnots(e.type, deg, pts.length));
    } else {
      const b = e.parts.B_SPLINE_CURVE;
      deg = b[0]; pts = b[1];
      if (e.parts.B_SPLINE_CURVE_WITH_KNOTS) { mults = e.parts.B_SPLINE_CURVE_WITH_KNOTS[0]; knots = e.parts.B_SPLINE_CURVE_WITH_KNOTS[1]; } else {
        const kind = e.parts.BEZIER_CURVE ? 'BEZIER_CURVE' : e.parts.UNIFORM_CURVE ? 'UNIFORM_CURVE' : 'QUASI_UNIFORM_CURVE';
        ({ mults, knots } = implicitKnots(kind, deg, pts.length));
      }
      if (e.parts.RATIONAL_B_SPLINE_CURVE) weights = e.parts.RATIONAL_B_SPLINE_CURVE[0].map(Number);
    }
    return { type: 'bspline', deg, pts: pts.map((p) => this.point(p)), w: weights, knots: expandKnots(knots.map(Number), mults) };
  }

  surface(ref) {
    const id = ref.r;
    const key = `s${id}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const e = this.get(ref);
    const T = e.type;
    let s;
    if (T === 'PLANE') s = { type: 'plane', f: this.placement(e.args[1]) };
    else if (T === 'CYLINDRICAL_SURFACE') s = { type: 'cylinder', f: this.placement(e.args[1]), r: measure(e.args[2]) * this.L };
    else if (T === 'CONICAL_SURFACE') s = { type: 'cone', f: this.placement(e.args[1]), r: measure(e.args[2]) * this.L, a: measure(e.args[3]) * this.A };
    else if (T === 'SPHERICAL_SURFACE') s = { type: 'sphere', f: this.placement(e.args[1]), r: measure(e.args[2]) * this.L };
    else if (T === 'TOROIDAL_SURFACE' || T === 'DEGENERATE_TOROIDAL_SURFACE') s = { type: 'torus', f: this.placement(e.args[1]), R: measure(e.args[2]) * this.L, r: measure(e.args[3]) * this.L };
    else if (T === 'SURFACE_OF_REVOLUTION') { const ax = this.placement(e.args[2]); s = { type: 'revolution', curve: this.curve(e.args[1]), f: ax }; }
    else if (T === 'SURFACE_OF_LINEAR_EXTRUSION') { const v = this.args(this.get(e.args[2]), 'VECTOR'); s = { type: 'extrusion', curve: this.curve(e.args[1]), d: scale(this.direction(v[1]), measure(v[2]) * this.L) }; }
    else if (T === 'B_SPLINE_SURFACE_WITH_KNOTS' || (!T && (e.parts.B_SPLINE_SURFACE || e.parts.B_SPLINE_SURFACE_WITH_KNOTS)) || T === 'BEZIER_SURFACE' || T === 'UNIFORM_SURFACE' || T === 'QUASI_UNIFORM_SURFACE') s = this.bsplineSurface(e);
    else if (T === 'RECTANGULAR_TRIMMED_SURFACE' || T === 'CURVE_BOUNDED_SURFACE') s = this.surface(e.args[1]);
    else throw new StepError(`cad.unsupportedSurface:${this.typeOf(e)}`);
    this.cache.set(key, s);
    return s;
  }

  bsplineSurface(e) {
    let uDeg; let vDeg; let grid; let uMults; let vMults; let uKnots; let vKnots; let uClosed; let vClosed; let weights = null;
    if (e.type) {
      const a = e.args;
      [uDeg, vDeg, grid] = [a[1], a[2], a[3]];
      uClosed = a[5]?.e === 'T'; vClosed = a[6]?.e === 'T';
      if (e.type === 'B_SPLINE_SURFACE_WITH_KNOTS') [uMults, vMults, uKnots, vKnots] = [a[8], a[9], a[10], a[11]];
      else { ({ mults: uMults, knots: uKnots } = implicitKnots(e.type.replace('SURFACE', 'CURVE'), uDeg, grid.length)); ({ mults: vMults, knots: vKnots } = implicitKnots(e.type.replace('SURFACE', 'CURVE'), vDeg, grid[0].length)); }
    } else {
      const b = e.parts.B_SPLINE_SURFACE;
      [uDeg, vDeg, grid] = [b[0], b[1], b[2]];
      uClosed = b[4]?.e === 'T'; vClosed = b[5]?.e === 'T';
      const k = e.parts.B_SPLINE_SURFACE_WITH_KNOTS;
      if (k) [uMults, vMults, uKnots, vKnots] = [k[0], k[1], k[2], k[3]];
      else {
        const kind = e.parts.BEZIER_SURFACE ? 'BEZIER_CURVE' : e.parts.UNIFORM_SURFACE ? 'UNIFORM_CURVE' : 'QUASI_UNIFORM_CURVE';
        ({ mults: uMults, knots: uKnots } = implicitKnots(kind, uDeg, grid.length)); ({ mults: vMults, knots: vKnots } = implicitKnots(kind, vDeg, grid[0].length));
      }
      if (e.parts.RATIONAL_B_SPLINE_SURFACE) weights = e.parts.RATIONAL_B_SPLINE_SURFACE[0].map((row) => row.map(Number));
    }
    const pts = grid.map((row) => row.map((p) => this.point(p)));
    const s = { type: 'bspline', uDeg, vDeg, pts, w: weights, uKnots: expandKnots(uKnots.map(Number), uMults), vKnots: expandKnots(vKnots.map(Number), vMults), uClosed: false, vClosed: false };
    // Closed in a direction: the first and last rows meet (the parameter is then unwrapped like an angle).
    const near = (a, b) => dist(a, b) < 1e-7 * (1 + Math.hypot(...a));
    s.uClosed = uClosed || pts[0].every((p, j) => near(p, pts.at(-1)[j]));
    s.vClosed = vClosed || pts.every((row) => near(row[0], row.at(-1)));
    return s;
  }

  // ───────────────────────── topology

  vertex(ref) { const e = this.get(ref); return this.point(this.args(e, 'VERTEX_POINT')[1]); }

  /** 3D points along an edge from its start vertex to its end vertex (once per edge, shared by its two faces). */
  edgePoints(ref) {
    const key = `e${ref.r}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const e = this.get(ref);
    const a = this.args(e, 'EDGE_CURVE');
    const p0 = this.vertex(a[1]); const p1 = this.vertex(a[2]);
    const c = this.curve(a[3]);
    const sense = a[4]?.e !== 'F';
    let pts;
    if (c.type === 'line') pts = [p0, p1];
    else {
      const [t0, t1] = edgeParams(c, p0, p1, sense, invertCurve);
      const ts = sampleCurve(c, t0, t1, this.tol, this.maxAngle);
      pts = ts.map((t) => evalCurve(c, t));
      // The ends are the vertices themselves (exactly the same numbers in every face).
      pts[0] = p0; pts[pts.length - 1] = p1;
    }
    this.cache.set(key, pts);
    return pts;
  }

  loop(ref) {
    const e = this.get(ref);
    if (this.has(e, 'VERTEX_LOOP')) return { segs: [], vertex: this.vertex(this.args(e, 'VERTEX_LOOP')[1]) };
    if (this.has(e, 'POLY_LOOP')) {
      const pts = this.args(e, 'POLY_LOOP')[1].map((p) => this.point(p));
      // Each polygon side is its own edge, keyed by its two points (shared with the neighbour face).
      return { segs: pts.map((p, k) => ({ edge: `p${pkey(p)}|${pkey(pts[(k + 1) % pts.length])}`, points: [p, pts[(k + 1) % pts.length]] })) };
    }
    const list = this.args(e, 'EDGE_LOOP')[1];
    const segs = list.map((oe) => {
      const a = this.args(this.get(oe), 'ORIENTED_EDGE');
      const pts = this.edgePoints(a[3]);
      return { edge: a[3].r, points: a[4]?.e === 'F' ? [...pts].reverse() : pts };
    });
    return { segs };
  }

  face(ref) {
    const e = this.get(ref);
    const a = this.args(e, 'ADVANCED_FACE') ?? this.args(e, 'FACE_SURFACE') ?? this.args(e, 'FACE');
    const bounds = a[1];
    let surface;
    let sense = true;
    if (e.type === 'FACE' || e.type === 'ORIENTED_FACE') {
      surface = null;
    } else {
      surface = this.surface(a[2]);
      sense = a[3]?.e !== 'F';
    }
    const loops = bounds.map((b) => {
      const ba = this.args(this.get(b), 'FACE_OUTER_BOUND') ?? this.args(this.get(b), 'FACE_BOUND');
      const l = this.loop(ba[1]);
      if (ba[2]?.e === 'F') l.segs = [...l.segs].reverse().map((s) => ({ ...s, points: [...s.points].reverse() }));
      return l;
    });
    const pts = loops[0]?.segs.flatMap((s) => s.points) ?? [];
    if (!surface) {
      // A face without its own surface (faceted): the plane of its first loop.
      surface = { type: 'plane', f: frame(pts[0], newellNormal(pts)) };
    } else if (surface.type === 'plane' && pts.length >= 3 && pts.some((p) => Math.abs(dot(sub(p, surface.f.o), surface.f.z)) > 10 * this.tol)) {
      // A plane that does not hold its own boundary (a careless writer): the plane of the boundary, facing
      // the way the given one does.
      const n = newellNormal(pts);
      surface = { type: 'plane', f: frame(pts[0], dot(n, surface.f.z) < 0 ? scale(n, -1) : n) };
    }
    return { surface, sense, loops };
  }

  shellFaces(ref) {
    const e = this.get(ref);
    const a = this.args(e, 'CLOSED_SHELL') ?? this.args(e, 'OPEN_SHELL') ?? this.args(e, 'ORIENTED_CLOSED_SHELL');
    if (e.type === 'ORIENTED_CLOSED_SHELL') return { faces: this.shellFaces(a[2]).faces, flip: a[3]?.e === 'F' };
    return { faces: a[1], flip: false };
  }

  /** Triangles of a solid (or closed shell): positions in mm, the faces that failed. */
  solid(ref) {
    const e = this.get(ref);
    const T = e.type;
    const shells = [];
    if (T === 'MANIFOLD_SOLID_BREP' || T === 'FACETED_BREP') shells.push({ ref: e.args[1], void: false });
    else if (T === 'BREP_WITH_VOIDS') { shells.push({ ref: e.args[1], void: false }); for (const v of e.args[2]) shells.push({ ref: v, void: true }); }
    else if (T === 'CLOSED_SHELL' || T === 'OPEN_SHELL') shells.push({ ref, void: false });
    else if (T === 'SHELL_BASED_SURFACE_MODEL') for (const s of e.args[1]) shells.push({ ref: s, void: false });
    const positions = [];
    let faces = 0; let failed = 0;
    for (const sh of shells) {
      const { faces: list, flip } = this.shellFaces(sh.ref);
      for (const f of list) {
        faces++;
        let tri = null;
        try {
          const face = this.face(f);
          if (flip !== sh.void) face.sense = !face.sense;
          tri = tessellateFace(face, { tol: this.tol, maxLen: this.maxLen, maxAngle: this.maxAngle });
        } catch (error) { this.noteOnce(String(error?.message ?? error)); }
        if (!tri) { failed++; continue; }
        for (const v of tri.positions) positions.push(v);
      }
    }
    return { positions, faces, failed };
  }

  noteOnce(msg) { if (!this.notes.includes(msg)) this.notes.push(msg); }

  // ───────────────────────── structure

  /** Every solid with its placements in the assembly: [{ ref, name, transforms: [4×3 matrix …] }]. */
  solids() {
    const SOLID = ['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP'];
    const reps = new Map(); // representation id → item refs
    const used = new Set();
    for (const e of this.data.values()) {
      const a = e.type ? e.args : null;
      if (!a || !/REPRESENTATION$/.test(e.type) || !Array.isArray(a[1])) continue;
      reps.set(e.id, a[1].map((r) => r.r).filter(Boolean));
    }
    // Names: a representation's product, an instance's own name (next assembly usage occurrence).
    const productOf = new Map();
    const instanceOf = new Map(); // relationship id → instance name
    const nameOfPds = (pds) => {
      const d = this.data.get(pds?.r);
      const def = d && this.data.get(d.args?.[2]?.r);
      if (!def) return '';
      if (def.type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE') return def.args[1] || def.args[0] || '';
      if (def.type !== 'PRODUCT_DEFINITION') return '';
      const pdf = this.data.get(def.args[2]?.r);
      const prod = pdf && this.data.get(pdf.args[2]?.r);
      return prod?.type === 'PRODUCT' ? prod.args[1] || prod.args[0] || '' : '';
    };
    for (const e of this.data.values()) {
      if (e.type === 'SHAPE_DEFINITION_REPRESENTATION') { const n = nameOfPds(e.args[0]); if (n) productOf.set(e.args[1]?.r, n); }
      if (e.type === 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') { const n = nameOfPds(e.args[1]); if (n) instanceOf.set(e.args[0]?.r, n); }
    }
    // Representation → its placements in the parents (through relationships with a transformation).
    const parents = new Map(); // child rep → [{ parent rep, T, name }]
    const link = (child, parent, T, name = '') => { if (!parents.has(child)) parents.set(child, []); parents.get(child).push({ parent, T, name }); };
    for (const e of this.data.values()) {
      if (e.type) continue;
      const rr = e.parts.REPRESENTATION_RELATIONSHIP;
      const wt = e.parts.REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION;
      if (!rr) continue;
      const child = rr[2]?.r; const parent = rr[3]?.r;
      if (!child || !parent) continue;
      let T = IDENTITY;
      if (wt) {
        const op = this.get(wt[0]);
        if (op.type === 'ITEM_DEFINED_TRANSFORMATION') T = mul(toMatrix(this.placement(op.args[3])), invert(toMatrix(this.placement(op.args[2]))));
      }
      link(child, parent, T, instanceOf.get(e.id) ?? '');
    }
    for (const e of this.data.values()) {
      // Shape representation relationships without a transformation join a part's representations.
      if (e.type === 'SHAPE_REPRESENTATION_RELATIONSHIP' || e.type === 'REPRESENTATION_RELATIONSHIP') {
        const a = e.args; const r1 = a[2]?.r; const r2 = a[3]?.r;
        if (r1 && r2) { link(r2, r1, IDENTITY); }
      }
    }
    // Mapped items: a representation placed inside another.
    for (const e of this.data.values()) {
      if (e.type !== 'MAPPED_ITEM') continue;
      const map = this.get(e.args[1]);
      const src = map.args[0]?.r; const origin = this.placement(map.args[1]);
      const target = this.get(e.args[2]);
      const to = target.type === 'AXIS2_PLACEMENT_3D' ? toMatrix(this.placement(e.args[2])) : IDENTITY;
      const T = mul(to, invert(toMatrix(origin)));
      for (const [rid, items] of reps) if (items.includes(e.id)) link(src, rid, T);
    }
    const memo = new Map();
    const placements = (rep, depth = 0) => {
      if (memo.has(rep)) return memo.get(rep);
      const ps = parents.get(rep);
      let out;
      if (!ps?.length || depth > 30) out = [{ M: IDENTITY, name: '' }];
      else {
        out = [];
        // The name nearest the part wins (an instance's own name over its parents').
        for (const { parent, T, name } of ps) for (const W of placements(parent, depth + 1)) out.push({ M: mul(W.M, T), name: name || W.name });
        // Identity links in both directions repeat a placement: keep each once.
        const seen = new Set();
        out = out.filter((m) => { const k = m.M.map((v) => v.toFixed(6)).join(','); if (seen.has(k)) return false; seen.add(k); return true; });
      }
      memo.set(rep, out);
      return out;
    };
    const list = [];
    for (const [rid, items] of reps) {
      for (const it of items) {
        const e = this.data.get(it);
        if (!e || !SOLID.includes(e.type) || used.has(it)) continue;
        used.add(it);
        const own = e.args[0] || productOf.get(rid) || [...(parents.get(rid) ?? [])].map((q) => productOf.get(q.parent)).find(Boolean) || '';
        list.push({ ref: { r: it }, name: own, transforms: placements(rid) });
      }
    }
    // Solids no representation lists (loose files): as they are.
    for (const e of this.data.values()) if (SOLID.includes(e.type) && !used.has(e.id)) list.push({ ref: { r: e.id }, name: e.args[0] || '', transforms: [{ M: IDENTITY, name: '' }] });
    // No solids: closed shells of surface models.
    if (!list.length) for (const e of this.data.values()) if (e.type === 'SHELL_BASED_SURFACE_MODEL') list.push({ ref: { r: e.id }, name: e.args[0] || '', transforms: [{ M: IDENTITY, name: '' }] });
    return list;
  }

  read(opts) {
    const u = this.units();
    this.L = u.length; this.A = u.angle;
    const solids = this.solids();
    if (!solids.length) throw new StepError('cad.noSolids');
    // Tolerances from the size of the model (a first pass over the points).
    let lo = [Infinity, Infinity, Infinity]; let hi = [-Infinity, -Infinity, -Infinity];
    for (const e of this.data.values()) if (e.type === 'CARTESIAN_POINT' && e.args[1]?.length === 3) for (let k = 0; k < 3; k++) { const v = e.args[1][k] * this.L; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const diag = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
    const q = { coarse: [3e-3, 15], normal: [1e-3, 9], fine: [3e-4, 5] }[opts.quality ?? 'normal'];
    this.tol = diag * q[0];
    this.maxAngle = (q[1] * Math.PI) / 180;
    this.maxLen = diag;
    const out = [];
    for (const s of solids) {
      const t = this.solid(s.ref);
      if (!t.positions.length) continue;
      // A closed result stays as it is (turned outward if it came inside out); one with mismatched face
      // directions is re-wound when that closes more of it.
      const before = meshStats(t.positions);
      if (before.openEdges) {
        const trial = orientTriangles([...t.positions]);
        if (meshStats(trial).openEdges < before.openEdges) t.positions = trial;
      } else if (before.volume < 0) {
        for (let i = 0; i < t.positions.length; i += 9) for (let c = 0; c < 3; c++) { const x = t.positions[i + 3 + c]; t.positions[i + 3 + c] = t.positions[i + 6 + c]; t.positions[i + 6 + c] = x; }
      }
      for (const { M, name } of s.transforms) {
        const pos = new Float64Array(t.positions.length);
        for (let i = 0; i < t.positions.length; i += 3) {
          const x = t.positions[i]; const y = t.positions[i + 1]; const z = t.positions[i + 2];
          pos[i] = M[0] * x + M[1] * y + M[2] * z + M[3];
          pos[i + 1] = M[4] * x + M[5] * y + M[6] * z + M[7];
          pos[i + 2] = M[8] * x + M[9] * y + M[10] * z + M[11];
        }
        out.push({ name: name || s.name, positions: pos, faces: t.faces, failed: t.failed });
      }
    }
    if (!out.length) throw new StepError(this.notes[0] ?? 'cad.noSolids');
    return { unit: this.L, solids: out, notes: this.notes };
  }
}

const measure = (v) => (typeof v === 'number' ? v : typeof v?.v === 'number' ? v.v : Array.isArray(v?.v) ? v.v[0] : Number(v));
const pkey = (p) => p.map((v) => v.toPrecision(12)).join(',');

function implicitKnots(kind, deg, n) {
  if (kind === 'BEZIER_CURVE') return { mults: [deg + 1, deg + 1], knots: [0, 1] };
  if (kind === 'UNIFORM_CURVE') { const m = n + deg + 1; return { mults: new Array(m).fill(1), knots: Array.from({ length: m }, (_, i) => i - deg) }; }
  const inner = n - deg - 1;
  return { mults: [deg + 1, ...new Array(Math.max(0, inner)).fill(1), deg + 1], knots: Array.from({ length: inner + 2 }, (_, i) => i) };
}

function newellNormal(pts) {
  let n = [0, 0, 0];
  for (let k = 0; k < pts.length; k++) { const a = pts[k]; const b = pts[(k + 1) % pts.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  return unit(n);
}

// 3 × 4 affine matrices, row-major [r00 r01 r02 tx, r10 … ty, r20 … tz].
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const toMatrix = (f) => [f.x[0], f.y[0], f.z[0], f.o[0], f.x[1], f.y[1], f.z[1], f.o[1], f.x[2], f.y[2], f.z[2], f.o[2]];
function mul(A, B) {
  const r = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[4 * i + j] = A[4 * i] * B[j] + A[4 * i + 1] * B[4 + j] + A[4 * i + 2] * B[8 + j];
    r[4 * i + 3] = A[4 * i] * B[3] + A[4 * i + 1] * B[7] + A[4 * i + 2] * B[11] + A[4 * i + 3];
  }
  return r;
}
function invert(M) {
  // Rigid placements: the transpose of the rotation.
  const R = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]];
  const t = [M[3], M[7], M[11]];
  const ti = [-(R[0] * t[0] + R[1] * t[1] + R[2] * t[2]), -(R[3] * t[0] + R[4] * t[1] + R[5] * t[2]), -(R[6] * t[0] + R[7] * t[1] + R[8] * t[2])];
  return [R[0], R[1], R[2], ti[0], R[3], R[4], R[5], ti[1], R[6], R[7], R[8], ti[2]];
}

/**
 * Consistent winding: neighbours across an edge are turned to run it the other way (from a first triangle
 * of each connected piece), then each piece faces outward (positive volume). A sound B-rep is unchanged; a
 * file with careless face directions comes out closed. Positions xyz per corner, changed in place.
 */
export function orientTriangles(pos) {
  const n = pos.length / 9;
  const key = (i) => `${pos[i]},${pos[i + 1]},${pos[i + 2]}`;
  const vkeys = new Array(3 * n);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) vkeys[3 * t + k] = key(9 * t + 3 * k);
  const edges = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = vkeys[3 * t + k]; const b = vkeys[3 * t + ((k + 1) % 3)];
    if (a === b) continue;
    const e = a < b ? `${a}|${b}` : `${b}|${a}`;
    let l = edges.get(e); if (!l) edges.set(e, (l = [])); l.push([t, a < b]);
  }
  const seen = new Uint8Array(n);
  const pieces = [];
  const flip = (t) => { for (let c = 0; c < 3; c++) { const i = 9 * t + 3 + c; const j = 9 * t + 6 + c; const x = pos[i]; pos[i] = pos[j]; pos[j] = x; } const v = vkeys[3 * t + 1]; vkeys[3 * t + 1] = vkeys[3 * t + 2]; vkeys[3 * t + 2] = v; };
  const forward = (t, a, b) => { for (let k = 0; k < 3; k++) if (vkeys[3 * t + k] === a && vkeys[3 * t + ((k + 1) % 3)] === b) return true; return false; };
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    const piece = [s]; seen[s] = 1;
    for (let q = 0; q < piece.length; q++) {
      const t = piece[q];
      for (let k = 0; k < 3; k++) {
        const a = vkeys[3 * t + k]; const b = vkeys[3 * t + ((k + 1) % 3)];
        if (a === b) continue;
        const l = edges.get(a < b ? `${a}|${b}` : `${b}|${a}`);
        if (!l || l.length !== 2) continue; // open or non-manifold: no rule
        for (const [o] of l) {
          if (o === t || seen[o]) continue;
          // o must run the edge b → a.
          if (forward(o, a, b)) flip(o);
          seen[o] = 1; piece.push(o);
        }
      }
    }
    pieces.push(piece);
  }
  // Outward, except a piece inside another one's box (a void: inward).
  const boxes = pieces.map((piece) => {
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (const t of piece) for (let k = 0; k < 9; k++) { const v = pos[9 * t + k]; const c = k % 3; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }
    return [lo, hi];
  });
  pieces.forEach((piece, i) => {
    const inside = boxes.some((b, j) => j !== i && [0, 1, 2].every((c) => b[0][c] < boxes[i][0][c] && b[1][c] > boxes[i][1][c]));
    let vol = 0;
    for (const t of piece) { const q = 9 * t; vol += dot([pos[q], pos[q + 1], pos[q + 2]], cross([pos[q + 3], pos[q + 4], pos[q + 5]], [pos[q + 6], pos[q + 7], pos[q + 8]])); }
    if ((vol < 0) !== inside) for (const t of piece) flip(t);
  });
  return pos;
}

/** Closed-mesh checks of triangles: { volume, area, openEdges, triangles } (positions xyz per corner). */
export function meshStats(pos) {
  let volume = 0; let areaSum = 0;
  const edges = new Map();
  const key = (i) => `${pos[i].toPrecision(10)},${pos[i + 1].toPrecision(10)},${pos[i + 2].toPrecision(10)}`;
  for (let i = 0; i < pos.length; i += 9) {
    const a = [pos[i], pos[i + 1], pos[i + 2]]; const b = [pos[i + 3], pos[i + 4], pos[i + 5]]; const c = [pos[i + 6], pos[i + 7], pos[i + 8]];
    volume += dot(a, cross(b, c)) / 6;
    areaSum += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
    const k = [key(i), key(i + 3), key(i + 6)];
    for (let j = 0; j < 3; j++) {
      const p = k[j]; const q = k[(j + 1) % 3];
      if (p === q) continue;
      const e = p < q ? `${p}|${q}` : `${q}|${p}`;
      const d = p < q ? 1 : -1;
      edges.set(e, (edges.get(e) ?? 0) + d);
    }
  }
  let open = 0;
  for (const v of edges.values()) if (v !== 0) open++;
  return { volume, area: areaSum, openEdges: open, triangles: pos.length / 9 };
}
