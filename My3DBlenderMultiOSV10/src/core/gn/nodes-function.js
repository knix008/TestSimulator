// Function nodes: numbers, rotations, matrices and text.
import { constant, makeOp, perElement } from './field.js';
import { bitsOf, coerce, cross, dot, eulerOfMat3, eulerOfQuat, IDENTITY, len, mat3OfQuat, matDet, matDir, matFlip, matInv, matMul, matOf, matParts, matPoint, quatInv, quatMix, quatMul, quatOfAxis, quatOfEuler, quatOfMat3, quatTurn, quatUnit, scale, sub, unit, wordsOf, axisAngleOfQuat } from './types.js';
import { hash1, hash2, hash3, hash4 } from '../noisetex.js';
import { blendColors, hslToRgb, rgbToHsl, blackbody, rampAt } from '../nodes-shade.js';
import { shared } from './eval.js';
import { typeOf } from './sockets.js';
import { tabled } from './mapping.js';

const UNIT = 1 / 0xffffffff;
export const chance = (...k) => (k.length === 1 ? hash1(k[0]) : k.length === 2 ? hash2(k[0], k[1]) : k.length === 3 ? hash3(k[0], k[1], k[2]) : hash4(k[0], k[1], k[2], k[3])) * UNIT;
const F = 'FunctionNode';
const I32 = (x) => (Number.isFinite(x) ? Math.max(-2147483648, Math.min(2147483647, Math.trunc(x))) | 0 : 0);
const gcd = (a, b) => { [a, b] = [Math.abs(a), Math.abs(b)]; while (b) [a, b] = [b, a % b]; return a; };
const INT_OPS = {
  ADD: (a, b) => (a + b) | 0, SUBTRACT: (a, b) => (a - b) | 0, MULTIPLY: (a, b) => Math.imul(a, b), DIVIDE: (a, b) => (b ? I32(a / b) : 0), MULTIPLY_ADD: (a, b, c) => (Math.imul(a, b) + c) | 0, ABSOLUTE: (a) => Math.abs(a) | 0, NEGATE: (a) => -a | 0,
  POWER: (a, b) => I32(a ** b), MINIMUM: Math.min, MAXIMUM: Math.max, SIGN: (a) => Math.sign(a), DIVIDE_ROUND: (a, b) => (b ? (a >= 0 ? I32((2 * a + b) / (2 * b)) : I32((2 * a - b) / (2 * b))) : 0), DIVIDE_FLOOR: (a, b) => (b ? Math.floor(a / b) : 0), DIVIDE_CEIL: (a, b) => (b ? Math.ceil(a / b) : 0),
  FLOORED_MODULO: (a, b) => (b ? a - Math.floor(a / b) * b : 0), MODULO: (a, b) => (b ? a % b : 0), GCD: gcd, LCM: (a, b) => (a && b ? Math.abs(Math.trunc(a / gcd(a, b)) * b) | 0 : 0),
};
const BOOLS = { AND: (a, b) => a && b, OR: (a, b) => a || b, NOT: (a) => !a, NAND: (a, b) => !(a && b), NOR: (a, b) => !(a || b), XNOR: (a, b) => !a === !b, XOR: (a, b) => !a !== !b, IMPLY: (a, b) => !a || b, NIMPLY: (a, b) => a && !b };
const BITS = { AND: (a, b) => a & b, OR: (a, b) => a | b, XOR: (a, b) => a ^ b, NOT: (a) => ~a, SHIFT: (a, s) => (s >= 32 || s <= -32 ? 0 : s >= 0 ? a << s : (a >>> -s) | 0), ROTATE: (a, s) => { const k = ((s % 32) + 32) % 32; return k ? (a << k) | (a >>> (32 - k)) : a; } };
const ROUNDS = { ROUND: (x) => (x < 0 ? -Math.round(-x) : Math.round(x)), FLOOR: Math.floor, CEILING: Math.ceil, TRUNCATE: Math.trunc };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const flag = (x) => (x ? 1 : 0);
const numbers = { LESS_THAN: (a, b) => a < b, LESS_EQUAL: (a, b) => a <= b, GREATER_THAN: (a, b) => a > b, GREATER_EQUAL: (a, b) => a >= b };

function compare(n) {
  const { operation: op, data_type: kind, mode } = n.p;
  const out = (inputs, fn) => ({ Result: perElement(inputs, ['BOOLEAN'], (...a) => flag(fn(...a)))[0] });
  const near = op === 'EQUAL' ? (d, e) => d <= e : (d, e) => d > e;
  if (kind === 'STRING') { const same = n.s('A') === n.s('B'); return { Result: constant('BOOLEAN', flag(op === 'EQUAL' ? same : !same)) }; }
  if (kind === 'INT') return out([n.f('A'), n.f('B')], numbers[op] ?? (op === 'EQUAL' ? (a, b) => a === b : (a, b) => a !== b));
  if (kind === 'FLOAT') return numbers[op] ? out([n.f('A'), n.f('B')], numbers[op]) : out([n.f('A'), n.f('B'), n.f('Epsilon')], (a, b, e) => near(Math.abs(a - b), e));
  if (kind === 'RGBA') {
    if (op === 'BRIGHTER' || op === 'DARKER') return out([n.f('A'), n.f('B')], (a, b) => (op === 'BRIGHTER' ? lum(a) > lum(b) : lum(a) < lum(b)));
    return out([n.f('A'), n.f('B'), n.f('Epsilon')], (a, b, e) => (op === 'EQUAL' ? [0, 1, 2].every((k) => Math.abs(a[k] - b[k]) <= e) : [0, 1, 2].some((k) => Math.abs(a[k] - b[k]) > e)));
  }
  const inputs = [n.f('A'), n.f('B'), n.linked('Epsilon') || n.socket('Epsilon') ? n.f('Epsilon') : constant('VALUE', 0)];
  const one = { LENGTH: len, AVERAGE: (v) => (v[0] + v[1] + v[2]) / 3 }[mode];
  if (one) return out(inputs, (a, b, e) => (numbers[op] ? numbers[op](one(a), one(b)) : near(Math.abs(one(a) - one(b)), e)));
  if (mode === 'DOT_PRODUCT') return out([...inputs, n.f('C')], (a, b, e, c) => (numbers[op] ? numbers[op](dot(a, b), c) : near(Math.abs(dot(a, b) - c), e)));
  if (mode === 'DIRECTION') return out([...inputs, n.f('Angle')], (a, b, e, c) => { const x = Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))); return numbers[op] ? numbers[op](x, c) : near(Math.abs(x - c), e); });
  return out(inputs, (a, b, e) => (numbers[op] ? numbers[op](a[0], b[0]) && numbers[op](a[1], b[1]) && numbers[op](a[2], b[2]) : op === 'EQUAL' ? [0, 1, 2].every((k) => Math.abs(a[k] - b[k]) <= e) : [0, 1, 2].some((k) => Math.abs(a[k] - b[k]) > e)));
}

// ─────────────── turning things towards other things
const AXIS = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const ortho = (v) => { const p = Math.abs(v[0]) > Math.abs(v[1]) && Math.abs(v[0]) > Math.abs(v[2]) ? [-v[1] - v[2], v[0], v[0]] : Math.abs(v[1]) > Math.abs(v[2]) ? [v[1], -v[0] - v[2], v[1]] : [v[2], v[2], -v[0] - v[1]]; return p; };
/** A rotation turned so that one of its axes looks along `vector`, freely or around one of its own axes. */
export function alignTo(q, vector, factor, axis, pivot) {
  if (!len(vector) || axis === pivot) return q;
  const old = quatTurn(q, AXIS[axis]); const want = unit(vector);
  if (pivot === 'AUTO') {
    let turn = cross(old, want);
    if (Math.abs(dot(turn, turn)) < 1e-14) turn = ortho(old);
    const full = angleNear(old, want);
    return quatMul(quatOfAxis(turn, factor * full), q);
  }
  const around = quatTurn(q, AXIS[pivot]);
  if (Math.abs(dot(around, old)) > 1 - 1e-4) return q;
  // Both seen along the pivot.
  const flat = (v) => sub(v, scale(around, dot(v, around)));
  const [a, b] = [flat(old), flat(want)];
  let angle = Math.atan2(dot(cross(a, b), around), dot(a, b));
  if (angle > Math.PI) angle -= 2 * Math.PI;
  return quatMul(quatOfAxis(around, angle * factor), q);
}
const angleNear = (a, b) => (dot(a, b) >= 0 ? 2 * Math.asin(Math.min(1, len(sub(a, b)) / 2)) : Math.PI - 2 * Math.asin(Math.min(1, len([a[0] + b[0], a[1] + b[1], a[2] + b[2]]) / 2)));

export function axesToRotation(first, second, a, b) {
  const p = unit(first); const s0 = unit(second); if (!len(p)) return [1, 0, 0, 0];
  let s = sub(s0, scale(p, dot(p, s0)));
  s = len(s) > 1e-6 ? unit(s) : unit(ortho(p));
  const c = 'XYZ'.replace(a, '').replace(b, '');
  const cols = { [a]: p, [b]: s };
  const right = 'XYZXYZ'.includes(a + b);
  cols[c] = right ? cross(p, s) : cross(s, p);
  // The third axis closes a right-handed set.
  return quatOfMat3([...cols.X, ...cols.Y, ...cols.Z]);
}

// ─────────────── text
const chars = (s) => Array.from(s);
const pad = (text, spec, right) => { const width = spec.width ?? 0; const gap = width - chars(text).length; if (gap <= 0) return text; const fill = spec.fill ?? ' '; const how = spec.align ?? (right ? '>' : '<'); return how === '>' ? fill.repeat(gap) + text : how === '^' ? fill.repeat(Math.floor(gap / 2)) + text + fill.repeat(Math.ceil(gap / 2)) : text + fill.repeat(gap); };
const expo = (s) => s.replace(/e([+-])(\d)$/, 'e$10$2');
const halfEven = (x, d) => { const s = Math.abs(x).toFixed(d); const exact = Math.abs(x) * 10 ** d; if (d < 16 && exact % 1 === 0.5 && Number.isInteger(exact * 2)) { const low = Math.floor(exact); return ((low % 2 ? low + 1 : low) / 10 ** d).toFixed(d); } return s; };
/** A number the way '{:…}' writes it. */
function formatOne(v, text, type) {
  const m = /^(?:(.)?([<>^]))?([+\- ])?(#)?(0)?(\d+)?(?:\.(\d+))?([a-zA-Z%])?$/u.exec(text);
  if (!m) return null;
  const spec = { fill: m[1], align: m[2], width: m[6] ? Number(m[6]) : 0 }; const how = m[8]; const digits = m[7] === undefined ? null : Number(m[7]);
  if (type === 'STRING') return pad(digits === null ? v : chars(v).slice(0, digits).join(''), spec, false);
  const sign = v < 0 || Object.is(v, -0) ? '-' : m[3] === '+' ? '+' : m[3] === ' ' ? ' ' : '';
  const a = Math.abs(v); let body;
  if (type === 'INT' && (!how || 'dxXobBc'.includes(how))) body = how === 'x' ? (m[4] ? '0x' : '') + a.toString(16) : how === 'X' ? (m[4] ? '0X' : '') + a.toString(16).toUpperCase() : how === 'o' ? (m[4] ? '0' : '') + a.toString(8) : how === 'b' || how === 'B' ? (m[4] ? `0${how}` : '') + a.toString(2) : how === 'c' ? String.fromCodePoint(a) : String(a);
  else if (how === 'f' || how === 'F') body = halfEven(a, digits ?? 6);
  else if (how === 'e' || how === 'E') { body = expo(a.toExponential(digits ?? 6)); if (how === 'E') body = body.toUpperCase(); }
  else if (how === '%') body = `${halfEven(a * 100, digits ?? 6)}%`;
  else if (how === 'g' || how === 'G' || digits !== null) { const d = digits === null ? 6 : Math.max(1, digits); const e = a ? Math.floor(Math.log10(Number(a.toPrecision(d)))) : 0; body = e < -4 || e >= d ? expo(Number(a.toPrecision(d)).toExponential()) : String(Number(a.toPrecision(d))); if (how === 'G') body = body.toUpperCase(); }
  else if (!how) { body = shortFloat(a); } else return null;
  if (m[5] && !m[2]) { const gap = spec.width - sign.length - body.length; return sign + '0'.repeat(Math.max(0, gap)) + body; }
  return pad(sign + body, spec, true);
}
/** The shortest decimal that is still the same single-precision number. */
function shortFloat(a) { const f = Math.fround(a); for (let d = 1; d <= 9; d++) { const s = Number(f.toPrecision(d)); if (Math.fround(s) === f) { const e = s ? Math.floor(Math.log10(s)) : 0; return e < -4 || e >= 16 ? expo(s.toExponential()) : String(s); } } return String(f); }
export function formatText(format, items) {
  let out = ''; let next = 0; let error = null;
  for (let i = 0; i < format.length; i++) {
    const c = format[i];
    if (c === '{' && format[i + 1] === '{') { out += '{'; i++; continue; }
    if (c === '}' && format[i + 1] === '}') { out += '}'; i++; continue; }
    if (c === '}') return { text: '', error: 'Invalid format: a closing brace on its own' };
    if (c !== '{') { out += c; continue; }
    const end = format.indexOf('}', i); if (end < 0) return { text: '', error: 'Invalid format: a brace that is not closed' };
    const inside = format.slice(i + 1, end); const at = inside.indexOf(':');
    const name = at < 0 ? inside : inside.slice(0, at); const spec = at < 0 ? '' : inside.slice(at + 1);
    const item = name === '' ? items[next++] : /^\d+$/.test(name) ? items[Number(name)] : items.find((x) => x.name === name);
    if (!item) return { text: '', error: `Format uses input that does not exist: "${name || next - 1}"` };
    const text = formatOne(item.value, spec, item.type);
    if (text === null) return { text: '', error: `Invalid specifier: "${spec}"` };
    out += text; i = end;
  }
  return { text: out, error };
}
/** A text's hash, over its bytes. */
export function hashText(s) { let h = 0; for (const b of new TextEncoder().encode(s)) h = (Math.imul(h, 37) + b) | 0; return h; }

const rot = (fn, ...names) => (n) => ({ Rotation: perElement(names.map((x) => n.f(x)), ['ROTATION'], fn)[0] });
const text = (value) => value;

export const functionNodes = ({ rgbToHsv, hsvToRgb }) => ({
  [`${F}AlignEulerToVector`]: (n) => { const { axis, pivot_axis } = n.p; return { Rotation: perElement([n.f('Rotation'), n.f('Factor'), n.f('Vector')], ['VECTOR'], (e, f, v) => (len(v) ? eulerOfQuat(alignTo(quatOfEuler(e), v, f, axis, pivot_axis)) : e))[0] }; },
  [`${F}AlignRotationToVector`]: (n) => { const { axis, pivot_axis } = n.p; return { Rotation: perElement([n.f('Rotation'), n.f('Factor'), n.f('Vector')], ['ROTATION'], (q, f, v) => alignTo(q, v, f, axis, pivot_axis))[0] }; },
  [`${F}AxesToRotation`]: (n) => { const { primary_axis: a, secondary_axis: b } = n.p; if (a === b) { n.warn('Primary and secondary axis have to be different'); return { Rotation: constant('ROTATION', [1, 0, 0, 0]) }; } return { Rotation: perElement([n.f('Primary Axis'), n.f('Secondary Axis')], ['ROTATION'], (p, s) => axesToRotation(p, s, a, b))[0] }; },
  [`${F}AxisAngleToRotation`]: rot((a, x) => quatOfAxis(a, x), 'Axis', 'Angle'),
  [`${F}BitMath`]: (n) => { const op = n.p.operation; return { Value: perElement(op === 'NOT' ? [n.f('A')] : [n.f('A'), n.f(/SHIFT|ROTATE/.test(op) ? 'Shift' : 'B')], ['INT'], BITS[op])[0] }; },
  [`${F}BooleanMath`]: (n) => { const fn = BOOLS[n.p.operation]; return { Boolean: perElement(n.p.operation === 'NOT' ? [n.f('Boolean')] : [n.f('Boolean'), n.f('Boolean_001')], ['BOOLEAN'], (a, b) => flag(fn(a, b)))[0] }; },
  [`${F}IntegerMath`]: (n) => ({ Value: perElement(n.sockets.inputs.map((s) => n.f(s.name)), ['INT'], INT_OPS[n.p.operation])[0] }),
  [`${F}CombineColor`]: (n) => { const { mode } = n.p; return { Color: perElement(['Red', 'Green', 'Blue', 'Alpha'].map((x) => n.f(x)), ['COLOR'], (a, b, c, d) => [...(mode === 'HSV' ? rgbOfHsv(a, b, c) : mode === 'HSL' ? hslToRgb([a, b, c]) : [a, b, c]), d])[0] }; },
  [`${F}SeparateColor`]: (n) => { const { mode } = n.p; const [r, g, b, a] = perElement([n.f('Color')], ['VALUE', 'VALUE', 'VALUE', 'VALUE'], (c) => { const x = c.slice(0, 3); return [...(mode === 'HSV' ? rgbToHsv(x) : mode === 'HSL' ? rgbToHsl(x) : x), c[3]]; }); return { Red: r, Green: g, Blue: b, Alpha: a }; },
  [`${F}CombineMatrix`]: (n) => ({ Matrix: perElement(n.sockets.inputs.map((s) => n.f(s.name)), ['MATRIX'], (...v) => v)[0] }),
  [`${F}SeparateMatrix`]: (n) => { const names = n.sockets.outputs.map((s) => s.name); const r = perElement([n.f('Matrix')], names.map(() => 'VALUE'), (m) => m); return Object.fromEntries(names.map((x, i) => [x, r[i]])); },
  [`${F}CombineTransform`]: (n) => ({ Transform: perElement([n.f('Translation'), n.f('Rotation'), n.f('Scale')], ['MATRIX'], (t, q, s) => { const m = matOf(t, q.map(Math.fround), [1, 1, 1]).map(Math.fround); for (let i = 0; i < 12; i++) m[i] *= s[i >> 2]; return m; })[0] }),
  [`${F}SeparateTransform`]: (n) => { const [Translation, Rotation, Scale] = perElement([n.f('Transform')], ['VECTOR', 'ROTATION', 'VECTOR'], (m) => { const p = matParts(m); return [p.t, p.q, p.s]; }); return { Translation, Rotation, Scale }; },
  [`${F}InvertMatrix`]: (n) => { const [Matrix, Invertible] = perElement([n.f('Matrix')], ['MATRIX', 'BOOLEAN'], (m) => { const i = matInv(m); return [i ?? IDENTITY, i ? 1 : 0]; }); return { Matrix, Invertible }; },
  [`${F}MatrixDeterminant`]: (n) => ({ Determinant: perElement([n.f('Matrix')], ['VALUE'], matDet)[0] }),
  [`${F}MatrixMultiply`]: (n) => ({ Matrix: perElement([n.f('Matrix'), n.f('Matrix_001')], ['MATRIX'], matMul)[0] }),
  [`${F}TransposeMatrix`]: (n) => ({ Matrix: perElement([n.f('Matrix')], ['MATRIX'], matFlip)[0] }),
  [`${F}TransformPoint`]: (n) => ({ Vector: perElement([n.f('Vector'), n.f('Transform')], ['VECTOR'], (v, m) => matPoint(m, v))[0] }),
  [`${F}TransformDirection`]: (n) => ({ Direction: perElement([n.f('Direction'), n.f('Transform')], ['VECTOR'], (v, m) => matDir(m, v))[0] }),
  [`${F}ProjectPoint`]: (n) => ({ Vector: perElement([n.f('Vector'), n.f('Transform')], ['VECTOR'], (v, m) => { const w = m[3] * v[0] + m[7] * v[1] + m[11] * v[2] + m[15]; const p = matPoint(m, v); return w ? scale(p, 1 / w) : [0, 0, 0]; })[0] }),
  [`${F}Compare`]: compare,
  [`${F}EulerToRotation`]: rot((e) => quatOfEuler(e), 'Euler'),
  [`${F}InvertRotation`]: rot((q) => quatInv(q), 'Rotation'),
  [`${F}QuaternionToRotation`]: rot((w, x, y, z) => quatUnit([w, x, y, z]), 'W', 'X', 'Y', 'Z'),
  [`${F}RotateRotation`]: (n) => ({ Rotation: perElement([n.f('Rotation'), n.f('Rotate By')], ['ROTATION'], n.p.rotation_space === 'LOCAL' ? (a, b) => quatMul(a, b) : (a, b) => quatMul(b, a))[0] }),
  [`${F}RotateVector`]: (n) => ({ Vector: perElement([n.f('Vector'), n.f('Rotation')], ['VECTOR'], (v, q) => quatTurn(q, v))[0] }),
  [`${F}RotationToEuler`]: (n) => ({ Euler: perElement([n.f('Rotation')], ['VECTOR'], eulerOfQuat)[0] }),
  [`${F}RotationToQuaternion`]: (n) => { const [W, X, Y, Z] = perElement([n.f('Rotation')], ['VALUE', 'VALUE', 'VALUE', 'VALUE'], (q) => q); return { W, X, Y, Z }; },
  [`${F}RotationToAxisAngle`]: (n) => { const [Axis, Angle] = perElement([n.f('Rotation')], ['VECTOR', 'VALUE'], axisAngleOfQuat); return { Axis, Angle }; },
  [`${F}RotateEuler`]: (n) => {
    const local = n.p.space === 'LOCAL'; const turn = n.p.rotation_type === 'AXIS_ANGLE';
    const put = (e, q) => eulerOfMat3(mat3OfQuat(local ? quatMul(quatOfEuler(e), q) : quatMul(q, quatOfEuler(e))));
    return { Rotation: turn ? perElement([n.f('Rotation'), n.f('Axis'), n.f('Angle')], ['VECTOR'], (e, a, x) => put(e, quatOfAxis(a, x)))[0] : perElement([n.f('Rotation'), n.f('Rotate By')], ['VECTOR'], (e, b) => put(e, quatOfEuler(b)))[0] };
  },
  [`${F}FloatToInt`]: (n) => { const fn = ROUNDS[n.p.rounding_mode]; return { Integer: perElement([n.f('Float')], ['INT'], (x) => I32(fn(x)))[0] }; },
  [`${F}HashValue`]: (n) => {
    const type = typeOf(n.p.data_type);
    if (type === 'STRING') return { Hash: perElement([n.f('Seed')], ['INT'], (s) => hash2(hashText(n.s('Value')), s) | 0)[0] };
    const words = (v) => wordsOf(type, v);
    return { Hash: perElement([n.f('Value'), n.f('Seed')], ['INT'], (v, s) => { const w = words(v); return hashWords(w, s); })[0] };
  },
  [`${F}RandomValue`]: (n) => {
    const type = typeOf(n.p.data_type); const [id, seed] = [n.f('ID'), n.f('Seed')];
    if (type === 'BOOLEAN') return { Value: perElement([n.f('Probability'), id, seed], ['BOOLEAN'], (p, i, s) => flag(chance(i, s) <= p))[0] };
    if (type === 'VALUE') return { Value: perElement([n.f('Min'), n.f('Max'), id, seed], ['VALUE'], (a, b, i, s) => chance(s, i) * (b - a) + a)[0] };
    if (type === 'INT') return { Value: perElement([n.f('Min'), n.f('Max'), id, seed], ['INT'], (a, b, i, s) => Math.max(a, Math.min(b, Math.floor(chance(i, s) * (b + 1 - a) + a))))[0] };
    return { Value: perElement([n.f('Min'), n.f('Max'), id, seed], ['VECTOR'], (a, b, i, s) => [0, 1, 2].map((k) => chance(s, i, k) * (b[k] - a[k]) + a[k]))[0] };
  },
  // ─────────────── constants
  [`${F}InputBool`]: (n) => ({ Boolean: constant('BOOLEAN', flag(n.p.boolean)) }),
  [`${F}InputInt`]: (n) => ({ Integer: constant('INT', coerce('INT', n.p.integer)) }),
  [`${F}InputColor`]: (n) => ({ Color: constant('COLOR', coerce('COLOR', n.p.value ?? n.p.color ?? [0.5, 0.5, 0.5, 1])) }),
  [`${F}InputVector`]: (n) => ({ Vector: constant('VECTOR', coerce('VECTOR', n.p.vector)) }),
  [`${F}InputRotation`]: (n) => ({ Rotation: constant('ROTATION', coerce('ROTATION', n.p.rotation_euler ?? [0, 0, 0])) }),
  [`${F}InputString`]: (n) => ({ String: text(String(n.p.string ?? '')) }),
  [`${F}InputSpecialCharacters`]: () => ({ 'Line Break': '\n', Tab: '\t' }),
  // ─────────────── text
  [`${F}FormatString`]: (n) => { const r = formatText(n.s('Format'), (n.p.format_items ?? []).map((x) => ({ name: x.name, type: typeOf(x.type), value: n.s(x.name) }))); if (r.error) n.warn(r.error); return { String: r.text }; },
  [`${F}FindInString`]: (n) => {
    const [s, key] = [chars(n.s('String')), chars(n.s('Search'))]; let first = -1; let count = 0;
    if (key.length) for (let i = 0; i + key.length <= s.length; i++) if (key.every((c, k) => s[i + k] === c)) { if (first < 0) first = i; count++; i += key.length - 1; }
    return { 'First Found': constant('INT', count ? first : 0), Count: constant('INT', count) };
  },
  [`${F}MatchString`]: (n) => { const [s, k] = [n.s('String'), n.s('Key')]; return { Result: constant('BOOLEAN', flag({ STARTS_WITH: s.startsWith(k), ENDS_WITH: s.endsWith(k), CONTAINS: s.includes(k) }[n.p.operation])) }; },
  [`${F}ReplaceString`]: (n) => { const find = n.s('Find'); const s = n.s('String'); return { String: find ? s.split(find).join(n.s('Replace')) : s }; },
  [`${F}SliceString`]: (n) => { const at = Math.max(0, n.s('Position')); return { String: chars(n.s('String')).slice(at, at + Math.max(0, n.s('Length'))).join('') }; },
  [`${F}StringLength`]: (n) => ({ Length: constant('INT', chars(n.s('String')).length) }),
  [`${F}ValueToString`]: (n) => { const v = n.s('Value'); return { String: n.p.data_type === 'INT' ? String(v) : `${v < 0 || Object.is(v, -0) ? '-' : ''}${halfEven(Math.fround(v), Math.max(0, Math.min(20, n.s('Decimals'))))}` }; },
  GeometryNodeStringJoin: (n) => ({ String: n.list('Strings').filter((x) => typeof x === 'string').join(n.s('Delimiter')) }),
});

/** Words and a seed as one whole number. */
export function hashWords(w, seed) {
  if (w.length === 1) return hash2(hash1(w[0]), seed) | 0;
  if (w.length === 3) return hash2(hash3(w[0], w[1], w[2]), seed) | 0;
  const rows = []; for (let i = 0; i < w.length; i += 4) rows.push(hash4(w[i], w[i + 1], w[i + 2], w[i + 3]));
  return hash2(rows.length === 4 ? hash4(...rows) : rows[0], seed) | 0;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ext = (n) => (n.p.extend === 'HORIZONTAL' ? 'HORIZONTAL' : 'EXTRAPOLATED');
/** Not turned round: a hue outside 0 to 1 stays at the end's red. */
const rgbOfHsv = (h, s, v) => [Math.abs(h * 6 - 3) - 1, 2 - Math.abs(h * 6 - 2), 2 - Math.abs(h * 6 - 4)].map((x) => ((clamp01(x) - 1) * s + 1) * v);
const SAFE = { MINIMUM: (a, b) => Math.min(a, b), MAXIMUM: (a, b) => Math.max(a, b), ARCSINE: (a) => Math.asin(Math.max(-1, Math.min(1, a))), ARCCOSINE: (a) => Math.acos(Math.max(-1, Math.min(1, a))) };
/** Nodes shared with shader trees that carry more here: a fourth colour value, rotations. By their id here. */
export const sharedNodes = ({ rgbToHsv, hsvToRgb }) => {
  const kit = { rgbToHsv, hsvToRgb };
  const mixed = (mode, a, b, f) => { const c = blendColors(mode, a.slice(0, 3), b.slice(0, 3), f, kit); return [c[0], c[1], c[2], a[3]]; };
  return {
    MATH: (n) => { const fn = SAFE[n.p.operation]; return fn ? { Value: perElement([n.f('A'), ...(fn.length > 1 ? [n.f('B')] : [])], ['VALUE'], n.p.use_clamp ? (...v) => clamp01(fn(...v)) : fn)[0] } : shared(n); },
    VECTOR_MATH: (n) => { const fn = { MINIMUM: Math.min, MAXIMUM: Math.max }[n.p.operation]; return fn ? { Vector: perElement([n.f('A'), n.f('B')], ['VECTOR'], (a, b) => a.map((x, k) => fn(x, b[k])))[0] } : shared(n); },
    COLOR_RAMP: (n) => { const Color = perElement([n.f('Fac')], ['COLOR'], (f) => rampAt(n.p, f, kit))[0]; return { Color, Alpha: perElement([Color], ['VALUE'], (c) => c[3])[0] }; },
    FLOAT_CURVE: (n) => { const c = n.p.curves?.C; return { Value: perElement([n.f('Factor'), n.f('Value')], ['VALUE'], (f, x) => x + (tabled(c, x, 0, 1, ext(n)) - x) * f)[0] }; },
    RGB_CURVES: (n) => { const c = n.p.curves ?? {}; return { Color: perElement([n.f('Fac'), n.f('Color')], ['COLOR'], (f, v) => [...[0, 1, 2].map((k) => v[k] + (tabled(c['RGB'[k]], tabled(c.C, v[k], 0, 1, ext(n)), 0, 1, ext(n)) - v[k]) * f), 1])[0] }; },
    VECTOR_CURVES: (n) => { const c = n.p.curves ?? {}; return { Vector: perElement([n.f('Fac'), n.f('Vector')], ['VECTOR'], (f, v) => v.map((x, k) => x + (tabled(c['XYZ'[k]], x, -1, 1, ext(n), -1) - x) * f))[0] }; },
    BLACKBODY: (n) => ({ Color: perElement([n.f('Temperature')], ['COLOR'], (t) => [...blackbody(t).map((x) => Math.max(0, x)), 1])[0] }),
    MIX: (n) => {
      const { data_type: t = 'FLOAT', clamp_factor: hold = true, blend_type: mode = 'MIX', clamp_result: top } = n.p;
      const type = typeOf(t); const own = hold === false ? (f) => f : (f) => (Array.isArray(f) ? f.map(clamp01) : clamp01(f));
      const fn = type === 'COLOR' ? (f, a, b) => { const c = mixed(mode, a, b, own(f)); return top ? c.map(clamp01) : c; } : type === 'VECTOR' ? (f, a, b) => { const g = own(f); return a.map((x, k) => { const q = Array.isArray(g) ? g[k] : g; return x * (1 - q) + b[k] * q; }); } : type === 'ROTATION' ? (f, a, b) => quatMix(a, b, own(f)) : (f, a, b) => { const g = own(f); return a * (1 - g) + b * g; };
      return { Result: perElement([n.f('Factor'), n.f('A', type), n.f('B', type)], [type], fn)[0] };
    },
    MIX_RGB: (n) => ({ [n.sockets.outputs[0].name]: perElement([n.f('Fac'), n.f('A', 'COLOR'), n.f('B', 'COLOR')], ['COLOR'], (f, a, b) => { const c = mixed(n.p.blend ?? 'MIX', a, b, clamp01(f)); return n.p.use_clamp ? c.map(clamp01) : c; })[0] }),
  };
};
export { bitsOf, makeOp };
