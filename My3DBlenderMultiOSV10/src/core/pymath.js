// mathutils for the Python interpreter: Vector, Euler, Quaternion and Matrix with the operators scripts use. They are arrays of
// plain numbers, so they can be assigned to a location or an operator's argument as they are.
import { Euler as Euler3, Matrix4, Quaternion as Quat3, Vector3 } from 'three';
import { fbm, noise3 } from './noise.js';

const n = (x) => Number(x?.v ?? x);
const list = (x) => Array.from(x ?? [], n);

/** The base of all: `__js_ops` tells the interpreter to look here for operators. */
class MathArray extends Array {
  // map, slice and the like give ordinary arrays.
  static get [Symbol.species]() { return Array; }
  get __js_ops() { return true; }
  static from3(values) { const out = new this(); for (const v of values) out.push(n(v)); return out; }
}

export class Vector extends MathArray {
  _with(values) { return Vector.from3(values); }
  __add__(o) { return this._with(this.map((x, i) => x + n(o[i]))); }
  __radd__(o) { return Array.isArray(o) ? this.__add__(o) : this.copy(); }
  __sub__(o) { return this._with(this.map((x, i) => x - n(o[i]))); }
  __rsub__(o) { return this._with(this.map((x, i) => n(o[i]) - x)); }
  __mul__(k) { return this._with(Array.isArray(k) ? this.map((x, i) => x * n(k[i])) : this.map((x) => x * n(k))); }
  __rmul__(k) { return this.__mul__(k); }
  __truediv__(k) { return this._with(this.map((x) => x / n(k))); }
  __neg__() { return this._with(this.map((x) => -x)); }
  __matmul__(o) { return this.dot(o); }
  get length_() { return Math.hypot(...this); }
  get length_squared() { return this.dot(this); }
  get magnitude() { return Math.hypot(...this); }
  get xy() { return this._with([this[0], this[1]]); }
  get xyz() { return this._with([this[0], this[1], this[2] ?? 0]); }
  dot(o) { return this.reduce((s, x, i) => s + x * n(o[i]), 0); }
  cross(b) { const o = list(b); return this._with([this[1] * o[2] - this[2] * o[1], this[2] * o[0] - this[0] * o[2], this[0] * o[1] - this[1] * o[0]]); }
  normalized() { const l = Math.hypot(...this) || 1; return this._with(this.map((x) => x / l)); }
  normalize() { const l = Math.hypot(...this) || 1; for (let i = 0; i < this.length; i++) this[i] /= l; return null; }
  lerp(o, k) { return this._with(this.map((x, i) => x + (n(o[i]) - x) * n(k))); }
  angle(o) { const b = Vector.from3(list(o)); return Math.acos(Math.max(-1, Math.min(1, this.normalized().dot(b.normalized())))); }
  copy() { return this._with(this); }
  negate() { for (let i = 0; i < this.length; i++) this[i] = -this[i]; return null; }
  rotate(r) { const q = r instanceof Quaternion ? r : r.to_quaternion(); const v = q.__matmul__(this); for (let i = 0; i < 3; i++) this[i] = v[i]; return null; }
  to_2d() { return this.xy; }
  project(o) { const b = Vector.from3(list(o)); return b.__mul__(this.dot(b) / (b.dot(b) || 1)); }
  reflect(m) { const b = Vector.from3(list(m)).normalized(); return this.__sub__(b.__mul__(2 * this.dot(b))); }
  to_tuple() { return [...this]; }
  to_3d() { return this.xyz; }
  to_4d() { return this._with([this[0], this[1], this[2] ?? 0, this[3] ?? 1]); }
  /** The turn that points one axis along this vector and keeps another as upright as it can, as Track To does. */
  to_track_quat(track = 'Z', up = 'Y') {
    const axis = (name) => { const v = new Vector3(); v.setComponent('XYZ'.indexOf(name.at(-1)), name.startsWith('-') ? -1 : 1); return v; };
    const dir = new Vector3(this[0], this[1], this[2] ?? 0).normalize();
    if (!dir.lengthSq()) return Quaternion.from3([1, 0, 0, 0]);
    const [t, u] = [axis(String(track)), axis(String(up))];
    // The frame the object has, and the one it is to have: track along dir, up towards world Z.
    const world = Math.abs(dir.z) > 0.99999 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
    const side = new Vector3().crossVectors(world, dir).normalize();
    const upTo = new Vector3().crossVectors(dir, side);
    const from = new Matrix4().makeBasis(new Vector3().crossVectors(u, t), u, t);
    const to = new Matrix4().makeBasis(side, upTo, dir);
    const q = new Quat3().setFromRotationMatrix(to.multiply(from.transpose()));
    return Quaternion.from3([q.w, q.x, q.y, q.z]);
  }
}

const three = (q) => new Quat3(q[1], q[2], q[3], q[0]);
const ofThree = (q) => Quaternion.from3([q.w, q.x, q.y, q.z]);
const threeOrder = (order) => [...(order ?? 'XYZ')].reverse().join('');

export class Quaternion extends MathArray {
  static make(a, angle) {
    const v = list(a ?? [1, 0, 0, 0]);
    if (angle === undefined) return Quaternion.from3(v);
    return ofThree(new Quat3().setFromAxisAngle(new Vector3(...v).normalize(), n(angle)));
  }
  __matmul__(o) {
    if (o instanceof Quaternion) return ofThree(three(this).multiply(three(o)));
    return Vector.from3(new Vector3(...list(o)).applyQuaternion(three(this)).toArray());
  }
  __mul__(o) { return this.__matmul__(o); }
  to_euler(order = 'XYZ') { const e = new Euler3().setFromQuaternion(three(this), threeOrder(order)); return Euler.make([e.x, e.y, e.z], order); }
  to_matrix() { return Matrix.ofThree(new Matrix4().makeRotationFromQuaternion(three(this)), 3); }
  inverted() { return ofThree(three(this).invert()); }
  conjugated() { return ofThree(three(this).conjugate()); }
  normalized() { return ofThree(three(this).normalize()); }
  slerp(o, k) { return ofThree(three(this).slerp(three(o), n(k))); }
  copy() { return Quaternion.from3(this); }
}

export class Euler extends MathArray {
  static make(a, order = 'XYZ') { const e = Euler.from3(list(a ?? [0, 0, 0])); Object.defineProperty(e, 'order', { value: String(order), writable: true }); return e; }
  to_quaternion() { return ofThree(new Quat3().setFromEuler(new Euler3(this[0], this[1], this[2], threeOrder(this.order)))); }
  to_matrix() { return this.to_quaternion().to_matrix(); }
  rotate_axis(axis, angle) { const turn = ofThree(new Quat3().setFromAxisAngle(new Vector3(axis === 'X' ? 1 : 0, axis === 'Y' ? 1 : 0, axis === 'Z' ? 1 : 0), n(angle))); const e = this.to_quaternion().__matmul__(turn).to_euler(this.order); for (let i = 0; i < 3; i++) this[i] = e[i]; return null; }
  copy() { return Euler.make(this, this.order); }
}

/** Rows of numbers, 3×3 or 4×4. */
export class Matrix extends MathArray {
  static ofRows(rows) { const m = new Matrix(); for (const r of rows) m.push(Vector.from3(list(r))); return m; }
  static ofThree(m, size = 4) { const e = m.elements; return Matrix.ofRows(Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_c, c) => e[c * 4 + r]))); }
  toThree() { const at = (r, c) => this[r]?.[c] ?? (r === c ? 1 : 0); return new Matrix4().set(...[0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => at(r, c)))); }
  __matmul__(o) {
    if (o instanceof Matrix) return Matrix.ofThree(this.toThree().multiply(o.toThree()), Math.max(this.length, o.length));
    return Vector.from3(new Vector3(...list(o).slice(0, 3)).applyMatrix4(this.toThree()).toArray());
  }
  __mul__(o) { return this.__matmul__(o); }
  get translation() { return Vector.from3([0, 1, 2].map((i) => this[i][3] ?? 0)); }
  set translation(v) { [0, 1, 2].forEach((i) => { this[i][3] = n(v[i]); }); }
  to_translation() { return this.translation; }
  to_quaternion() { return this._parts().q; }
  to_euler(order = 'XYZ') { return this.to_quaternion().to_euler(order); }
  to_scale() { return this._parts().s; }
  to_3x3() { return Matrix.ofThree(this.toThree(), 3); }
  to_4x4() { return Matrix.ofThree(this.toThree(), 4); }
  decompose() { const { p, q, s } = this._parts(); return [p, q, s]; }
  _parts() {
    const [p, q, s] = [new Vector3(), new Quat3(), new Vector3()];
    this.toThree().decompose(p, q, s);
    return { p: Vector.from3(p.toArray()), q: ofThree(q), s: Vector.from3(s.toArray()) };
  }
  inverted() { return Matrix.ofThree(this.toThree().invert(), this.length); }
  transposed() { return Matrix.ofThree(this.toThree().transpose(), this.length); }
  copy() { return Matrix.ofRows(this); }
}

/** The module: `native(name, fn(args, kwargs))` and `names` (a class with attributes) come from the interpreter. */
export function mathutilsModule(native) {
  const matrix = native('Matrix', ([rows]) => (rows ? Matrix.ofRows(rows) : Matrix.ofThree(new Matrix4())));
  const axisVec = (a) => (typeof a === 'string' ? new Vector3(a === 'X' ? 1 : 0, a === 'Y' ? 1 : 0, a === 'Z' ? 1 : 0) : new Vector3(...list(a)).normalize());
  const size = (s) => (s === undefined ? 4 : n(s));
  Object.assign(matrix, {
    Rotation: native('Rotation', ([angle, s, axis = 'Z']) => Matrix.ofThree(new Matrix4().makeRotationAxis(axisVec(axis), n(angle)), size(s))),
    Translation: native('Translation', ([v]) => Matrix.ofThree(new Matrix4().makeTranslation(...list(v)))),
    Scale: native('Scale', ([k, s]) => Matrix.ofThree(new Matrix4().makeScale(n(k), n(k), n(k)), size(s))),
    Diagonal: native('Diagonal', ([v]) => Matrix.ofThree(new Matrix4().makeScale(...list(v).slice(0, 3)), list(v).length)),
    Identity: native('Identity', ([s]) => Matrix.ofThree(new Matrix4(), size(s))),
    LocRotScale: native('LocRotScale', ([p, r, s]) => Matrix.ofThree(new Matrix4().compose(new Vector3(...list(p ?? [0, 0, 0])), r ? three(r instanceof Quaternion ? r : Euler.make(r, r.order).to_quaternion()) : new Quat3(), new Vector3(...list(s ?? [1, 1, 1]))))),
  });
  const at = (p) => { const v = list(p); return [v[0], v[1], v[2] ?? 0]; };
  return {
    noise: {
      noise: native('noise', ([p]) => noise3(...at(p))),
      fractal: native('fractal', ([p, h, lacunarity, octaves]) => { void h; void lacunarity; return fbm(...at(p), Math.max(1, Math.round(n(octaves ?? 4)))); }),
      turbulence: native('turbulence', ([p, octaves]) => Math.abs(fbm(...at(p), Math.max(1, Math.round(n(octaves ?? 4)))))),
      random: native('random', () => Math.random()), seed_set: native('seed_set', () => null),
    },
    Vector: native('Vector', ([x]) => Vector.from3(list(x ?? [0, 0, 0]))),
    Euler: native('Euler', ([x, order]) => Euler.make(x, order)),
    Quaternion: native('Quaternion', ([a, b]) => Quaternion.make(a, b)),
    Matrix: matrix,
  };
}
