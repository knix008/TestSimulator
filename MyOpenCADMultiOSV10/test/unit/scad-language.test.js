// The SCAD language checklist: one test per feature of the language reference (2021.01 and the newer
// development features: function literals, object(), textmetrics() / fontmetrics(), linear_extrude v and
// segments, rotate_extrude start …). Each test runs real programs on the interpreter (src/cad/scadlang) and
// checks the values, the echo text, the warnings or the geometry — fragment counts and echo formatting as the
// reference implementation gives them.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { loadManifold, loadFonts, runScad } from '../../src/cad/scadlang/index.js';
import { fragments } from '../../src/cad/scadlang/geometry.js';
import { csgTree } from '../../src/cad/scadlang/csg-tree.js';
import { exportScadResult } from '../../src/cad/scadlang/export.js';
import { stlBinary, writeAmf, write3mf } from '../../src/cad/mesh-formats.js';

before(async () => { await loadManifold(); });

/** Runs a program (fonts loaded first). */
async function run(src, opts = {}) { await loadFonts(src); return runScad(src, opts); }
/** The echo lines of a program. */
const echoes = async (src, opts) => { const r = await run(src, opts); assert.equal(r.error, undefined, r.error?.message); return r.echoes; };
/** What echo(expr) prints, without "ECHO: ". */
const show = async (expr, opts) => (await echoes(`echo(${expr});`, opts))[0].replace(/^ECHO: /, '');
const near = (a, b, tol = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} vs ${b}`);
/** Bounding box of a 3D result: [[minX, maxX], [minY, maxY], [minZ, maxZ]]. */
const box3 = (r) => [0, 1, 2].map((i) => [Math.min(...r.verts.map((v) => v[i])), Math.max(...r.verts.map((v) => v[i]))]);
const box2 = (r) => { const pts = r.outlines.flat(); return [0, 1].map((i) => [Math.min(...pts.map((v) => v[i])), Math.max(...pts.map((v) => v[i]))]); };
const nearBox = (got, want, tol = 1e-5, what = '') => got.forEach((g, i) => { near(g[0], want[i][0], tol, `${what} min[${i}]`); near(g[1], want[i][1], tol, `${what} max[${i}]`); });

// Files for include / use / import / surface.
const tetVerts = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const tetTris = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
const tetItem = { name: 'tet', color: [1, 0, 0], vertices: Float32Array.from(tetVerts), triangles: Uint32Array.from(tetTris) };
function png(width, height, gray) {
  const crc = (b) => zlib.crc32(b) >>> 0;
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = gray[y * width + x];
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const dxfSquares = ['0', 'SECTION', '2', 'ENTITIES',
  '0', 'LWPOLYLINE', '8', 'A', '90', '4', '70', '1', '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
  '0', 'LWPOLYLINE', '8', 'B', '90', '4', '70', '1', '10', '20', '20', '0', '10', '22', '20', '0', '10', '22', '20', '2', '10', '20', '20', '2',
  '0', 'ENDSEC', '0', 'EOF'].join('\n');
const FILES = {
  'lib.scad': 'libvar = 5;\nmodule part() cube(libvar);\nfunction twice(x) = 2 * x;\ncube(100);\n',
  'deep/inner.scad': 'function inner() = 42;\n',
  'deep/outer.scad': 'include <inner.scad>\nfunction outer() = inner() + 1;\n',
  't.off': 'OFF\n4 4 0\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n3 0 2 1\n3 0 1 3\n3 0 3 2\n3 1 2 3\n',
  't.stl': 'solid t\nfacet normal 0 0 -1\nouter loop\nvertex 0 0 0\nvertex 0 1 0\nvertex 1 0 0\nendloop\nendfacet\nfacet normal 0 -1 0\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 0 1\nendloop\nendfacet\nfacet normal -1 0 0\nouter loop\nvertex 0 0 0\nvertex 0 0 1\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 1 1 1\nouter loop\nvertex 1 0 0\nvertex 0 1 0\nvertex 0 0 1\nendloop\nendfacet\nendsolid t\n',
  'b.stl': stlBinary([tetItem]),
  't.obj': 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n',
  't.amf': writeAmf([tetItem]),
  't.3mf': write3mf([tetItem]),
  'sq.dxf': dxfSquares,
  'sq.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect x="0" y="0" width="72" height="72"/></svg>',
  'mm.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="0" y="0" width="20" height="10"/></svg>',
  'h.dat': '# height map\n0 1 2\n1 2 3\n',
  'h.png': png(2, 2, [255, 0, 0, 255]),
};
const withFiles = (src, opts = {}) => run(src, { files: FILES, ...opts });

// ───────────────────────── literals, operators, ranges

test('literals: numbers in decimal and exponent form', async () => {
  assert.equal(await show('1, 2.5, 1e3, 1.5e-3, .5, 1E2, 007'), '1, 2.5, 1000, 0.0015, 0.5, 100, 7');
});

test('literals: strings with escape sequences, booleans and undef', async () => {
  // echo() writes strings in quotes as they are (no escapes put back).
  assert.equal(await show('"a\\tb", "q\\"q", "\\u00e9", "\\x41", true, false, undef'), '"a\tb", "q"q", "é", "A", true, false, undef');
  assert.equal(await show('len("\\n"), ord("\\t")'), '1, 9');
});

test('arithmetic operators + - * / % and the exponent ^ (right-associative, above unary minus)', async () => {
  assert.equal(await show('1 + 2, 5 - 7, 3 * 4, 7 / 2, 7 % 3, -7 % 3, 2 ^ 10'), '3, -2, 12, 3.5, 1, -1, 1024');
  assert.equal(await show('2 ^ 3 ^ 2, -2 ^ 2, 2 ^ -1, (-8) ^ (1 / 3)'), '512, -4, 0.5, nan');
});

test('comparison and logical operators, ! negation (no bitwise operators in the language)', async () => {
  assert.equal(await show('1 < 2, 2 <= 2, 3 > 4, 4 >= 4, 1 == 1.0, 1 != 2, "a" < "b", [1, 2] < [1, 3], true > false'), 'true, true, false, true, true, true, true, true, true');
  assert.equal(await show('true && false, false || true, !true, !0, !"", ![], !undef'), 'false, true, false, true, true, true, true');
  const r = await run('echo(1 & 2);');
  assert.ok(r.error, '& is not an operator');
});

test('ternary operator, nested', async () => {
  assert.equal(await show('1 ? "y" : "n", 0 ? "y" : "n", 1 > 2 ? "a" : 2 > 1 ? "b" : "c"'), '"y", "n", "b"');
});

test('ranges: [b:e], [b:s:e], negative steps, fractional steps, empty, begin > end deprecation', async () => {
  assert.equal(await show('[0:2], [0:0.5:1], [0:-1:-2]'), '[0 : 1 : 2], [0 : 0.5 : 1], [0 : -1 : -2]');
  assert.deepEqual(await echoes('for (i = [0 : 0.25 : 1]) echo(i);'), ['ECHO: 0', 'ECHO: 0.25', 'ECHO: 0.5', 'ECHO: 0.75', 'ECHO: 1']);
  assert.equal(await show('[for (i = [3 : -1 : 0]) i], [for (i = [0 : -1 : 3]) i], [for (i = [0 : 0.1 : 0.3]) i]'), '[3, 2, 1, 0], [], [0, 0.1, 0.2, 0.3]');
  const r = await run('echo([for (i = [3 : 1]) i]);');
  assert.equal(r.echoes[0], 'ECHO: [1, 2, 3]');
  assert.match(r.warnings[0], /^DEPRECATED: Using ranges of the form \[begin:end\] with begin value greater than the end value is deprecated in file model\.scad, line 1$/);
});

test('undefined operations give undef and a warning naming the types', async () => {
  const r = await run('x = 1 + "a";\ny = [1, 2] + [1];\necho(x, y, -"s");');
  assert.equal(r.echoes[0], 'ECHO: undef, undef, undef');
  assert.deepEqual(r.warnings, [
    'WARNING: undefined operation (number + string) in file model.scad, line 1',
    'WARNING: undefined operation (vector + vector) in file model.scad, line 2',
    'WARNING: undefined operation (-string) in file model.scad, line 3',
  ]);
});

// ───────────────────────── vectors and matrices

test('vectors: element-wise + and -, scalar * and /, dot product, negation, indexing and .x .y .z', async () => {
  assert.equal(await show('[1, 2] + [3, 4], [5, 5] - [1, 2], [1, 2] * 2, 3 * [1, 2], [2, 4] / 2, 2 / [1, 2], [1, 2, 3] * [4, 5, 6], -[1, -2]'), '[4, 6], [4, 3], [2, 4], [3, 6], [1, 2], [2, 1], 32, [-1, 2]');
  assert.equal(await show('[1, 2, 3][1], [1, 2, 3][1.7], [1, 2, 3][5], [1, 2, 3].x, [1, 2, 3].y, [1, 2, 3].z, [[1, 2], [3, 4]][1][0]'), '2, 2, undef, 1, 2, 3, 3');
});

test('matrices: matrix × vector, vector × matrix, matrix × matrix, matrix + matrix', async () => {
  assert.equal(await show('[[1, 2], [3, 4]] * [1, 1], [1, 1] * [[1, 2], [3, 4]], [[1, 2], [3, 4]] * [[0, 1], [1, 0]], [[1, 2], [3, 4]] + [[1, 1], [1, 1]]'), '[3, 7], [4, 6], [[2, 1], [4, 3]], [[2, 3], [4, 5]]');
  assert.equal(await show('[[1, 0, 0, 5], [0, 1, 0, 6], [0, 0, 1, 7]] * [1, 2, 3, 1]'), '[6, 8, 10]');
});

test('cross and norm', async () => {
  assert.equal(await show('cross([1, 0, 0], [0, 1, 0]), cross([2, 3], [4, 5]), norm([3, 4]), norm([1, 2, 2]), norm([])'), '[0, 0, 1], -2, 5, 3, 0');
  const r = await run('echo(cross([1, 2], [1, 2, 3]));');
  assert.equal(r.echoes[0], 'ECHO: undef');
  assert.match(r.warnings[0], /Invalid vector parameter for cross\(\)/);
});

// ───────────────────────── strings

test('str() writes values: numbers to 6 digits, vectors with quoted strings, ranges, undef', async () => {
  assert.equal(await show('str("a", 1, 1.5, true, [1, "b"], [0 : 2], undef), str(), str(1 / 3), str(123456789), str(0.000012345), str(1e6), str(-0)'), '"a11.5true[1, "b"][0 : 1 : 2]undef", "", "0.333333", "1.23457e+8", "0.000012345", "1e+6", "0"');
});

test('chr, ord and len with Unicode', async () => {
  assert.equal(await show('chr(65), chr([72, 105]), chr(65, 66), chr([0 : 2] + [0, 0, 0]), chr(233), chr(8364)'), '"A", "Hi", "AB", "", "é", "€"');
  assert.equal(await show('ord("a"), ord("€"), len("héllo"), len([1, [2, 3]]), len("")'), '97, 8364, 5, 2, 0');
  const r = await run('echo(ord("ab"), len(5));');
  assert.equal(r.echoes[0], 'ECHO: 97, undef');
});

test('concat', async () => {
  assert.equal(await show('concat([1], [2, 3], 4), concat("ab", [1]), concat([[1]], [[2]]), concat()'), '[1, 2, 3, 4], ["ab", 1], [[1], [2]], []');
});

test('search: characters in strings, in tables by column, numbers, vectors, match counts', async () => {
  const data = '[["a", 1], ["b", 2], ["c", 3], ["d", 4], ["a", 5], ["b", 6], ["c", 7], ["d", 8], ["e", 9]]';
  assert.equal(await show('search("a", "abcdabcd"), search("e", "abcdabcd"), search("a", "abcdabcd", 0), search("abc", "abcdabcd")'), '[0], [], [[0, 4]], [0, 1, 2]');
  assert.equal(await show(`search("a", ${data}, 0), search("abc", ${data}), search("e", ${data}), search("ab", ${data}, 2)`), '[[0, 4]], [0, 1, 2], [8], [[0, 4], [1, 5]]');
  assert.equal(await show(`search(3, ${data}, 0, 1), search(5, [1, 5, 3, 5]), search(5, [1, 5, 3, 5], 0), search([1, 3], [1, 5, 3, 5])`), '[2], [1], [1, 3], [0, 2]');
  assert.equal(await show('search([[1, 2]], [[0, 1], [1, 2], [1, 2]], 0)'), '[[1, 2]]');
});

test('lookup: interpolation, ends and exact keys', async () => {
  assert.equal(await show('lookup(1.5, [[1, 10], [2, 20]]), lookup(0, [[1, 10], [2, 20]]), lookup(5, [[1, 10], [2, 20]]), lookup(2, [[3, 30], [1, 10], [2, 20]]), lookup(2.5, [[3, 30], [1, 10], [2, 20]])'), '15, 10, 20, 20, 25');
});

// ───────────────────────── type tests

test('type tests: is_undef, is_bool, is_num, is_string, is_list, is_function, is_object', async () => {
  assert.equal(await show('is_undef(undef), is_undef(0), is_bool(false), is_bool(0), is_num(1), is_num(0 / 0), is_num(1 / 0), is_num("1")'), 'true, false, true, false, true, false, true, false');
  assert.equal(await show('is_string("s"), is_string(["s"]), is_list([]), is_list("ab"), is_list([0 : 2]), is_function(function(x) x), is_function(1), is_object(object()), is_object([])'), 'true, false, true, false, false, true, false, true, false');
});

// ───────────────────────── math

test('abs, sign, floor, round (halves away from zero), ceil', async () => {
  assert.equal(await show('abs(-1.5), abs(2), sign(-3), sign(0), sign(4), floor(-1.5), floor(1.5), round(2.5), round(-2.5), round(1.4), ceil(-1.2), ceil(1.2)'), '1.5, 2, -1, 0, 1, -2, 1, 3, -3, 1, -1, 2');
});

test('trigonometry in degrees, exact at the special angles; atan2', async () => {
  assert.equal(await show('sin(30), sin(90), sin(180), cos(60), cos(90), cos(180), tan(45), tan(0), sin(-30), sin(390)'), '0.5, 1, 0, 0.5, 0, -1, 1, 0, -0.5, 0.5');
  assert.equal(await show('asin(0.5), acos(0.5), atan(1), atan2(1, 1), atan2(-1, 0), atan2(0, -1), asin(2)'), '30, 60, 45, 45, -90, 180, nan');
  const r = await run('echo(sin(30) == 0.5, cos(60) == 0.5, tan(45) == 1, sin(180) == 0);');
  assert.equal(r.echoes[0], 'ECHO: true, true, true, true');
});

test('ln, log (base 10 and two-argument), pow, sqrt, exp', async () => {
  assert.equal(await show('ln(exp(1)), log(100), log(2, 8), pow(2, 10), pow(4, 0.5), sqrt(16), sqrt(-1), exp(0), ln(0)'), '1, 2, 3, 1024, 2, 4, nan, 1, -inf');
});

test('min and max with numbers and with one vector argument', async () => {
  assert.equal(await show('min(3, 1, 2), max(3, 1, 2), min([4, 2, 8]), max([4, 2, 8]), min([]), max(1, "a"), min(5)'), '1, 3, 2, 8, undef, undef, 5');
});

test('rands: count, range, the same numbers for the same seed', async () => {
  const r = await echoes('a = rands(0, 1, 5, 42); b = rands(0, 1, 5, 42); c = rands(0, 1, 5, 43); d = rands(5, 6, 3);\necho(len(a), a == b, a == c, [for (x = concat(a, c)) if (x < 0 || x >= 1) x], [for (x = d) if (x < 5 || x >= 6) x], rands(2, 2, 2));');
  assert.equal(r[0], 'ECHO: 5, true, false, [], [], [2, 2]');
});

test('number formatting of echo: inf, nan, -0, large and small numbers', async () => {
  assert.equal(await show('1 / 0, -1 / 0, 0 / 0, -0, 1e6, 999999, 1234567, 0.0001, 0.00001, 1e-7, 3.14159265'), 'inf, -inf, nan, 0, 1e+6, 999999, 1.23457e+6, 0.0001, 0.00001, 1e-7, 3.14159');
});

// ───────────────────────── list comprehensions

test('list comprehension: for with ranges, vectors and strings; several variables', async () => {
  assert.equal(await show('[for (i = [0 : 3]) i * i], [for (c = "ab") c], [for (a = [1, 2], b = [3, 4]) [a, b]]'), '[0, 1, 4, 9], ["a", "b"], [[1, 3], [1, 4], [2, 3], [2, 4]]');
});

test('list comprehension: if and if / else', async () => {
  assert.equal(await show('[for (i = [0 : 5]) if (i % 2 == 0) i], [for (i = [0 : 3]) if (i > 1) i else -i], [for (i = [0 : 3]) if (i > 0) if (i < 3) i]'), '[0, 2, 4], [0, -1, 2, 3], [1, 2]');
  assert.equal(await show('[for (i = [0 : 3]) if (i > 1) "big" else if (i == 1) "one" else "zero"]'), '["zero", "one", "big", "big"]');
});

test('list comprehension: each (vectors, ranges, strings) and let', async () => {
  assert.equal(await show('[each [1, 2], 3], [each [0 : 2]], [each "ab"], [for (i = [0 : 1]) each [i, i]], [for (x = [1 : 3]) let (y = x * x) y], [let (a = 2) for (i = [0 : 1]) a + i]'), '[1, 2, 3], [0, 1, 2], ["a", "b"], [0, 0, 1, 1], [1, 4, 9], [2, 3]');
});

test('list comprehension: nested for and C-style for', async () => {
  assert.equal(await show('[for (i = [0 : 1]) for (j = [0 : 1]) [i, j]], [for (i = 0; i < 3; i = i + 1) i], [for (i = 0, j = 10; i < 3; i = i + 1, j = j - 1) [i, j]], [for (a = 1; a < 100; a = a * 3) a]'), '[[0, 0], [0, 1], [1, 0], [1, 1]], [0, 1, 2], [[0, 10], [1, 9], [2, 8]], [1, 3, 9, 27, 81]');
});

test('list comprehension: parenthesised parts and mixed plain elements', async () => {
  assert.equal(await show('[-1, for (i = [0 : 1]) i, 9], [(for (i = [0 : 1]) i)], [if (true) 1, 2]'), '[-1, 0, 1, 9], [0, 1], [1, 2]');
});

// ───────────────────────── functions

test('function literals: values, called directly, passed as arguments, printed', async () => {
  assert.equal(await show('let (f = function(x) x + 1) f(2), (function(a, b = 2) a * b)(4), let (apply = function(g, v) g(v)) apply(function(y) y * 3, 5)'), '3, 8, 15');
  assert.equal(await show('function(x, y = 2) x * y'), 'function(x, y = 2) (x * y)');
});

test('closures capture the scope they were made in', async () => {
  assert.deepEqual(await echoes('function adder(n) = function(x) x + n;\nadd3 = adder(3);\nn = 100;\necho(add3(4), adder(10)(1), [for (k = [1 : 3]) adder(k)(0)]);'), ['ECHO: 7, 11, [1, 2, 3]']);
});

test('named functions: default parameters, named arguments, recursion', async () => {
  assert.deepEqual(await echoes('function f(a, b = 10, c = a + 1) = [a, b, c];\nfunction fact(n) = n <= 1 ? 1 : n * fact(n - 1);\necho(f(1), f(1, c = 0), f(b = 2, a = 3), fact(10));'), ['ECHO: [1, 10, 2], [1, 10, 0], [3, 2, 4], 3.6288e+6']);
});

test('tail recursion runs deep (100000 calls); ordinary recursion at least 1000 deep', async () => {
  assert.deepEqual(await echoes('function sum(n, acc = 0) = n == 0 ? acc : sum(n - 1, acc + n);\necho(sum(100000));'), ['ECHO: 5.00005e+9']);
  assert.deepEqual(await echoes('function count(n) = let (m = n - 1) n == 0 ? 0 : assert(n > 0) count(m);\necho(count(50000));'), ['ECHO: 0']);
  assert.deepEqual(await echoes('function f(n) = n == 0 ? 0 : 1 + f(n - 1);\necho(f(1000));'), ['ECHO: 1000']);
});

test('endless recursion stops with the SCAD language message and a trace', async () => {
  const r = await run('function f(n) = 1 + f(n + 1);\necho(f(0));');
  assert.match(r.error.message, /^Recursion detected calling function 'f' in file model\.scad, line 1$/);
  assert.ok(r.error.trace.length && r.error.trace.every((t) => t.startsWith('TRACE: ')), 'trace lines');
  const m = await run('module m() m();\nm();');
  assert.match(m.error.message, /^Recursion detected calling module 'm' in file model\.scad, line 1$/);
});

// ───────────────────────── let, assign, echo, assert

test('let expressions bind in order (later names see earlier ones); let module', async () => {
  assert.equal(await show('let (a = 1, b = a + 1, c = b * 2) [a, b, c]'), '[1, 2, 4]');
  assert.deepEqual(await echoes('x = 5;\nlet (x = 2, y = x * 3) echo(x, y);\necho(x);'), ['ECHO: 2, 6', 'ECHO: 5']);
});

test('assign() is deprecated but works', async () => {
  const r = await run('assign(a = 3) echo(a);');
  assert.deepEqual(r.echoes, ['ECHO: 3']);
  assert.match(r.warnings[0], /^DEPRECATED: The assign\(\) module will be removed in future releases/);
});

test('variables: the last assignment wins at the place of the first, with a warning', async () => {
  const r = await run('a = 1;\necho(a);\na = 2;');
  assert.deepEqual(r.echoes, ['ECHO: 2']);
  assert.equal(r.warnings[0], 'WARNING: a was assigned on line 1 but was overwritten in file model.scad, line 3');
});

test('echo statement and echo expression (assignments run first); named echo arguments', async () => {
  assert.deepEqual(await echoes('echo("a", 1);\nx = echo("in expr") 5;\necho(x = x, y = "s");\nfunction f(v) = echo(str("f ", v)) v * 2;\necho(f(2));'), ['ECHO: "in expr"', 'ECHO: "a", 1', 'ECHO: x = 5, y = "s"', 'ECHO: "f 2"', 'ECHO: 4']);
  assert.deepEqual(await echoes('echo();'), ['ECHO: ']);
});

test('echo formatting exactly as the reference prints values', async () => {
  assert.deepEqual(await echoes('echo([1, 2], "str", undef, true, [0 : 2], [[1, "a"], []], 1 / 3, -0.5, function(x) x * 2, object(a = 1, b = "x"));'),
    ['ECHO: [1, 2], "str", undef, true, [0 : 1 : 2], [[1, "a"], []], 0.333333, -0.5, function(x) (x * 2), { a = 1; b = "x"; }']);
});

test('assert: passes silently; fails with the expression, the message as a value, the line and a trace', async () => {
  assert.deepEqual(await echoes('assert(true);\nassert(1 < 2, "fine") echo("after");'), ['ECHO: "after"']);
  const r = await run('x = 1;\nassert(x > 2, "too small");');
  assert.equal(r.error.message, 'Assertion \'(x > 2)\' failed: "too small" in file model.scad, line 2');
  const f = await run('function g(v) = assert(v > 0, str("bad ", v)) v;\nmodule m() echo(g(-1));\nm();');
  assert.equal(f.error.message, 'Assertion \'(v > 0)\' failed: "bad -1" in file model.scad, line 1');
  assert.deepEqual(f.error.trace, ["TRACE: called by 'g', in file model.scad, line 2.", "TRACE: called by 'm', in file model.scad, line 3."]);
  const plain = await run('assert(false);');
  assert.equal(plain.error.message, "Assertion 'false' failed in file model.scad, line 1");
});

// ───────────────────────── special variables

test('special variables: defaults of $fn $fa $fs $t $preview and the view variables', async () => {
  assert.equal(await show('$fn, $fa, $fs, $t, $preview, $vpr, $vpt, $vpd, $vpf'), '0, 12, 2, 0, false, [55, 0, 25], [0, 0, 0], 140, 22.5');
  assert.equal(await show('$t, $preview, $vpd', { specials: { $t: 0.25, $preview: true, $vpd: 300 } }), '0.25, true, 300');
});

test('special variables are dynamically scoped (seen by called modules and functions)', async () => {
  assert.deepEqual(await echoes('function f() = $fn;\nmodule m() echo($fn, f());\nm($fn = 7);\nlet ($fn = 3) m();\nm();'), ['ECHO: 7, 7', 'ECHO: 3, 3', 'ECHO: 0, 0']);
  const r = await run('echo($nothing);');
  assert.equal(r.echoes[0], 'ECHO: undef');
  assert.equal(r.warnings[0], "WARNING: Ignoring unknown variable '$nothing' in file model.scad, line 1");
});

test('$children, $parent_modules and parent_module()', async () => {
  assert.deepEqual(await echoes('module a() echo($children, $parent_modules, parent_module(0), parent_module(1));\nmodule b() a() { cube(1); cube(2); }\nb();'), ['ECHO: 2, 2, "a", "b"']);
  const r = await run('module c() echo(parent_module(3));\nc();');
  assert.equal(r.echoes[0], 'ECHO: undef');
  assert.match(r.warnings[0], /Parent module index \(3\) greater than the number of modules on the stack/);
});

test('$fn, $fa and $fs set the fragment count of circles exactly as get_fragments_from_r', async () => {
  const formula = (r, fn, fs, fa) => (r < 0.00000095367431640625 ? 3 : fn > 0 ? Math.trunc(fn >= 3 ? fn : 3) : Math.ceil(Math.max(Math.min(360 / fa, (r * 2 * Math.PI) / fs), 5)));
  for (const r of [0.0000001, 0.5, 1, 2, 5, 10, 50, 1000]) for (const [fn, fs, fa] of [[0, 2, 12], [0, 0.5, 5], [0, 0.01, 1], [7, 2, 12], [2, 2, 12], [3.9, 2, 12], [100, 2, 12]]) assert.equal(fragments(r, fn, fs, fa), formula(r, fn, fs, fa), `r ${r} fn ${fn} fs ${fs} fa ${fa}`);
  const counts = async (src) => (await run(src)).outlines[0].length;
  assert.equal(await counts('circle(10);'), 30);
  assert.equal(await counts('circle(1);'), 5);
  assert.equal(await counts('circle(5, $fs = 0.5);'), 30);
  assert.equal(await counts('circle(5, $fa = 5, $fs = 0.1);'), 72);
  assert.equal(await counts('circle(5, $fn = 7.9);'), 7);
  assert.equal(await counts('circle(5, $fn = 2);'), 3);
  const r = await run('circle(1, $fs = 0, $fa = 0);');
  assert.ok(r.warnings.some((w) => /\$fs too small - clamping to 0\.01/.test(w)) && r.warnings.some((w) => /\$fa too small/.test(w)));
});

// ───────────────────────── modules and children

test('modules: parameters, defaults, named arguments, recursion, $ arguments', async () => {
  const r = await run('module bar(w, h = 2, $fn = 6) { echo(w, h, $fn); cube([w, h, 1]); }\nbar(3);\ntranslate([0, 5, 0]) bar(h = 1, w = 4);\nmodule stack(n) { if (n > 0) { cube(1); translate([0, 0, 1]) stack(n - 1); } }\ntranslate([10, 0, 0]) stack(4);');
  assert.deepEqual(r.echoes, ['ECHO: 3, 2, 6', 'ECHO: 4, 1, 6']);
  near(r.volume, 6 + 4 + 4, 1e-9, 'volume');
  const deep = await run('module m(n) { if (n > 0) m(n - 1); else cube(1); }\nm(800);');
  assert.equal(deep.error, undefined, deep.error?.message);
  near(deep.volume, 1);
});

test('children(), children(i), children([list]), children([range]), $children', async () => {
  const r = await run('module m() { echo($children); children(0); translate([0, 0, 5]) children([1 : 2]); translate([0, 0, 10]) children([0, 2]); }\nm() { cube(1); translate([2, 0, 0]) cube(1); translate([4, 0, 0]) cube(1); }');
  assert.deepEqual(r.echoes, ['ECHO: 3']);
  near(r.volume, 5, 1e-9);
  const all = await run('module twice() { children(); translate([5, 0, 0]) children(); }\ntwice() { cube(1); cube([1, 2, 1]); }');
  near(all.volume, 4, 1e-9);
  const bad = await run('module m() children(5);\nm() cube(1);');
  assert.match(bad.warnings[0], /Children index \(5\) out of bounds \(1 children\)/);
});

test('children run in the caller scope; modules see the caller\'s $ variables', async () => {
  assert.deepEqual(await echoes('module outer() { x = 1; $s = 2; children(); }\nx = 10;\nouter() echo(x, $s);'), ['ECHO: 10, 2']);
});

test('unknown modules and functions are warned with the line', async () => {
  const r = await run('cube(1);\nfoo();\necho(bar(1));\nq = zz;');
  // Assignments run before the instances (as the SCAD language does).
  assert.deepEqual(r.warnings, [
    "WARNING: Ignoring unknown variable 'zz' in file model.scad, line 4",
    "WARNING: Ignoring unknown module 'foo' in file model.scad, line 2",
    "WARNING: Ignoring unknown function 'bar' in file model.scad, line 3",
  ]);
});

// ───────────────────────── include and use

test('include brings in everything (variables, top-level geometry); use only functions and modules', async () => {
  const inc = await withFiles('include <lib.scad>\necho(libvar, twice(2));\ntranslate([200, 0, 0]) part();');
  assert.deepEqual(inc.echoes, ['ECHO: 5, 4']);
  near(inc.volume, 1e6 + 125, 1e-3, 'the included cube(100) is drawn');
  const use = await withFiles('use <lib.scad>\necho(twice(2));\npart();');
  assert.deepEqual(use.echoes, ['ECHO: 4']);
  near(use.volume, 125, 1e-9, 'the used file\'s own geometry is not drawn; its variables are its own');
  const hidden = await withFiles('use <lib.scad>\necho(libvar);');
  assert.match(hidden.warnings[0], /Ignoring unknown variable 'libvar'/);
});

test('include paths are relative to the including file; missing files warn', async () => {
  assert.deepEqual((await withFiles('use <deep/outer.scad>\necho(outer());')).echoes, ['ECHO: 43']);
  const r = await withFiles('include <nothere.scad>\ncube(1);');
  assert.ok(r.warnings.some((w) => /Can't open include file 'nothere\.scad'/.test(w)));
  assert.deepEqual(r.missing, ['nothere.scad']);
});

// ───────────────────────── 2D primitives

test('square: number, vector, center', async () => {
  near((await run('square(3);')).area, 9);
  const r = await run('square([2, 3], center = true);');
  near(r.area, 6); nearBox(box2(r), [[-1, 1], [-1.5, 1.5]]);
});

test('circle: r and d, fragments, points from +X counterclockwise', async () => {
  const r = await run('circle(d = 4, $fn = 6);');
  assert.equal(r.outlines[0].length, 6);
  nearBox(box2(r), [[-2, 2], [-Math.sqrt(3), Math.sqrt(3)]], 1e-6);
  near((await run('circle(r = 10, $fn = 4);')).area, 200, 1e-6);
});

test('polygon: points only, with paths (holes), even-odd for nested paths', async () => {
  near((await run('polygon([[0, 0], [10, 0], [0, 10]]);')).area, 50);
  const holed = await run('polygon([[0, 0], [10, 0], [10, 10], [0, 10], [2, 2], [8, 2], [8, 8], [2, 8]], [[0, 1, 2, 3], [4, 5, 6, 7]]);');
  near(holed.area, 64); assert.equal(holed.outlines.length, 2);
  near((await run('polygon(points = [[0, 0], [4, 0], [4, 4], [0, 4], [9, 9]], paths = [[0, 1, 2, 3]], convexity = 2);')).area, 16);
});

test('text: size, halign and valign', async () => {
  const base = await run('text("A");');
  const big = await run('text("A", size = 20);');
  near(box2(big)[1][1], 2 * box2(base)[1][1], 1e-4, 'twice the size, twice the height');
  const centred = box2(await run('text("A", halign = "center", valign = "center");'));
  near(centred[0][0] + centred[0][1], 0, 0.6, 'centred horizontally'); near(centred[1][0] + centred[1][1], 0, 0.3, 'centred vertically');
  assert.ok(box2(await run('text("A", halign = "right");'))[0][1] < 0.3, 'right aligned: the advance ends at x = 0');
  assert.ok(box2(await run('text("A", valign = "top");'))[1][1] < 0.3, 'top aligned: the ascent (font units, as the reference) ends at y = 0');
  assert.ok(box2(await run('text("Ag", valign = "bottom");'))[1][0] > -0.1, 'bottom aligned: the descent starts at y = 0');
});

test('text: spacing, direction, language, script and font styles', async () => {
  const w = (r) => box2(r)[0][1] - box2(r)[0][0];
  const ab = await run('text("AB");');
  assert.ok(w(await run('text("AB", spacing = 2);')) > w(ab) * 1.4, 'spacing widens');
  const ttb = box2(await run('text("AB", direction = "ttb");'));
  assert.ok(ttb[1][1] - ttb[1][0] > ttb[0][1] - ttb[0][0], 'top to bottom is tall');
  const rtl = await run('text("AB", direction = "rtl");');
  near(rtl.area, ab.area, 1e-6, 'right to left draws the same glyphs');
  near((await run('text("AB", language = "en", script = "latin");')).area, ab.area, 1e-6, 'language and script');
  assert.ok((await run('text("A", font = "Liberation Sans:style=Bold");')).area > (await run('text("A");')).area * 1.2, 'bold has more ink');
  assert.ok((await run('text("A", font = "Liberation Serif");')).area !== (await run('text("A");')).area, 'another family');
});

test('import of DXF (layer, origin, scale) and SVG (dpi, center, units)', async () => {
  near((await withFiles('import("sq.dxf");')).area, 104);
  near((await withFiles('import("sq.dxf", layer = "B");')).area, 4);
  nearBox(box2(await withFiles('import("sq.dxf", layer = "B", origin = [20, 0], scale = 2);')), [[0, 4], [0, 4]]);
  near((await withFiles('import("sq.svg");')).area, 25.4 * 25.4, 1e-4, 'unitless 72 at 72 dpi is one inch');
  near((await withFiles('import("sq.svg", dpi = 96);')).area, 19.05 * 19.05, 1e-4, '72 at 96 dpi');
  near((await withFiles('import("mm.svg");')).area, 200, 1e-6, 'millimetre page');
  nearBox(box2(await withFiles('import("mm.svg", center = true);')), [[-10, 10], [-5, 5]]);
});

// ───────────────────────── 3D primitives

test('cube: number, vector, center', async () => {
  near((await run('cube(2);')).volume, 8);
  const r = await run('cube([1, 2, 3], center = true);');
  near(r.volume, 6); nearBox(box3(r), [[-0.5, 0.5], [-1, 1], [-1.5, 1.5]]);
});

test('sphere: r and d, rings and fragments as the reference (verts = fragments × rings)', async () => {
  const s10 = await run('sphere(10);');
  assert.equal(s10.verts.length, 30 * 15);
  const s1 = await run('sphere(1);');
  assert.equal(s1.verts.length, 5 * 3);
  const sd = await run('sphere(d = 10, $fa = 5, $fs = 0.1);');
  assert.equal(sd.verts.length, 72 * 36);
  // The first ring sits at half a ring step below the pole.
  const s4 = await run('sphere(r = 2, $fn = 4);');
  assert.equal(s4.verts.length, 8);
  near(box3(s4)[2][1], 2 * Math.cos(Math.PI / 4), 1e-6);
});

test('cylinder: h, r, r1 / r2, d, d1 / d2, center, cones, fragments of the larger radius', async () => {
  assert.equal((await run('cylinder(h = 5, r = 10);')).verts.length, 60);
  const cone = await run('cylinder(h = 5, r1 = 0, r2 = 3);');
  assert.equal(cone.verts.length, 10 + 1);
  const c = await run('cylinder(h = 2, d1 = 4, d2 = 2, center = true, $fn = 7);');
  assert.equal(c.verts.length, 14); nearBox(box3(c), [[-2 * Math.cos(Math.PI / 7), 2], [-2 * Math.sin(3 * Math.PI / 7), 2 * Math.sin(3 * Math.PI / 7)], [-1, 1]], 1e-5);
  near((await run('cylinder(h = 3, r = 1, $fn = 4);')).volume, 6, 1e-9);
  const amb = await run('cylinder(h = 1, r = 1, r1 = 2);');
  assert.ok(amb.warnings.some((w) => /Cylinder parameters ambiguous/.test(w)));
});

test('polyhedron: faces (clockwise from outside), legacy triangles with a deprecation, convexity', async () => {
  const pts = '[[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]';
  const f = await run(`polyhedron(points = ${pts}, faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]], convexity = 2);`);
  near(f.volume, 1 / 6); assert.deepEqual(f.warnings, []);
  const t = await run(`polyhedron(${pts}, triangles = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]);`);
  near(t.volume, 1 / 6);
  assert.match(t.warnings[0], /^DEPRECATED: polyhedron\(triangles=\[\]\) will be removed/);
  const quads = await run('polyhedron([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [1, 1, 2]], [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [1, 0, 3], [2, 1, 3]]);');
  near(quads.volume, 8 / 3, 1e-9);
});

// ───────────────────────── transforms

test('translate', async () => {
  nearBox(box3(await run('translate([1, 2, 3]) cube(1);')), [[1, 2], [2, 3], [3, 4]]);
  nearBox(box2(await run('translate([1, 2]) square(1);')), [[1, 2], [2, 3]]);
});

test('rotate: [x, y, z] angles, a with an axis v, 2D', async () => {
  nearBox(box3(await run('rotate([0, 0, 90]) cube([2, 1, 1]);')), [[-1, 0], [0, 2], [0, 1]]);
  nearBox(box3(await run('rotate(90, [1, 0, 0]) cube([1, 2, 1]);')), [[0, 1], [-1, 0], [0, 2]]);
  nearBox(box3(await run('rotate(a = 180, v = [1, 1, 0]) cube(1);')), [[0, 1], [0, 1], [-1, 0]]);
  nearBox(box2(await run('rotate(45) square(2);')), [[-Math.SQRT2, Math.SQRT2], [0, 2 * Math.SQRT2]], 1e-6);
});

test('scale: number and vector', async () => {
  near((await run('scale(2) cube(1);')).volume, 8);
  nearBox(box3(await run('scale([2, 3, 4]) cube(1);')), [[0, 2], [0, 3], [0, 4]]);
});

test('resize: new size, auto (all axes or per axis)', async () => {
  nearBox(box3(await run('resize([10, 20, 30]) cube(1);')), [[0, 10], [0, 20], [0, 30]]);
  nearBox(box3(await run('resize([10, 0, 0], auto = true) cube([2, 1, 4]);')), [[0, 10], [0, 5], [0, 20]]);
  nearBox(box3(await run('resize([10, 0, 0], auto = [false, true, false]) cube([2, 1, 4]);')), [[0, 10], [0, 5], [0, 4]]);
  nearBox(box2(await run('resize([4, 0], auto = true) square([2, 1]);')), [[0, 4], [0, 2]]);
});

test('mirror', async () => {
  nearBox(box3(await run('mirror([1, 0, 0]) cube(1);')), [[-1, 0], [0, 1], [0, 1]]);
  nearBox(box3(await run('mirror([1, 1, 0]) cube(1);')), [[-1, 0], [-1, 0], [0, 1]], 1e-6);
});

test('multmatrix: 3×4 and 4×4 matrices', async () => {
  nearBox(box3(await run('multmatrix([[1, 0, 0, 5], [0, 1, 0, 0], [0, 0, 1, 0]]) cube(1);')), [[5, 6], [0, 1], [0, 1]]);
  const shear = await run('multmatrix([[1, 0, 1, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) cube(1);');
  near(shear.volume, 1, 1e-9); nearBox(box3(shear), [[0, 2], [0, 1], [0, 1]]);
});

test('color: names (any case), alpha, #rgb #rgba #rrggbb #rrggbbaa, vectors', async () => {
  const c = async (src) => (await run(`${src} cube(1);`)).color;
  assert.deepEqual(await c('color("red")'), [1, 0, 0, 1]);
  assert.deepEqual(await c('color("Red", 0.5)'), [1, 0, 0, 0.5]);
  assert.deepEqual(await c('color(c = "steelblue")'), [70 / 255, 130 / 255, 180 / 255, 1]);
  assert.deepEqual(await c('color("#0f0")'), [0, 1, 0, 1]);
  assert.deepEqual(await c('color("#00f8")'), [0, 0, 1, 0x88 / 255]);
  assert.deepEqual(await c('color("#ff000080")'), [1, 0, 0, 0x80 / 255]);
  assert.deepEqual(await c('color([0, 0, 1, 0.25])'), [0, 0, 1, 0.25]);
  assert.deepEqual(await c('color([0.5, 0.5, 0.5], alpha = 0.1)'), [0.5, 0.5, 0.5, 0.1]);
  const bad = await run('color("notacolour") cube(1);');
  assert.match(bad.warnings[0], /Unable to parse color "notacolour"/);
});

test('offset: r (rounded), delta (sharp), chamfer, negative', async () => {
  near((await run('offset(r = 1, $fn = 4) square(10);')).area, 142, 1e-9);
  const round = await run('offset(r = 1, $fn = 64) square(10);');
  assert.ok(round.area > 143 && round.area < 100 + 40 + Math.PI, `round ${round.area}`);
  near((await run('offset(delta = 1) square(10);')).area, 144, 1e-9);
  near((await run('offset(delta = 1, chamfer = true) square(10);')).area, 144 - 4 * (Math.SQRT2 - 1) ** 2, 1e-6);
  near((await run('offset(-1) square(10);')).area, 64, 1e-9);
});

test('hull: 2D and 3D', async () => {
  near((await run('hull() { circle(1, $fn = 4); translate([5, 0]) circle(1, $fn = 4); }')).area, 12, 1e-9);
  near((await run('hull() { cube(1); translate([4, 0, 0]) cube(1); }')).volume, 5, 1e-9);
});

test('minkowski: 2D and 3D', async () => {
  near((await run('minkowski() { square(2); circle(1, $fn = 4); }')).area, 14, 1e-9);
  near((await run('minkowski() { cube(2); cube(1); }')).volume, 27, 1e-9);
});

test('projection: cut = false (shadow) and cut = true (section at z = 0)', async () => {
  near((await run('projection() rotate([45, 0, 0]) cube(2);')).area, 4 * Math.SQRT2, 1e-6);
  near((await run('projection(cut = true) translate([0, 0, -1]) cube([3, 4, 5]);')).area, 12, 1e-9);
  near((await run('projection(cut = true) translate([0, 0, 1]) cube([3, 4, 5]);')).dim, 0);
});

// ───────────────────────── booleans

test('union, difference, intersection (explicit and implicit union)', async () => {
  near((await run('union() { cube(1); translate([1, 0, 0]) cube(1); }')).volume, 2, 1e-9);
  near((await run('cube(1); translate([0.5, 0, 0]) cube(1);')).volume, 1.5, 1e-9);
  near((await run('difference() { cube(2); cube(1); }')).volume, 7, 1e-9);
  near((await run('intersection() { cube(2); translate([1, 1, 1]) cube(2); }')).volume, 1, 1e-9);
  near((await run('difference() { square(4); square(2); }')).area, 12, 1e-9);
});

test('intersection_for', async () => {
  near((await run('intersection_for (i = [0, 45]) rotate(i) square(10, center = true);')).area, 200 * (Math.SQRT2 - 1) * 2 / Math.SQRT2 * Math.SQRT2 / 2 * 2 / 2 * 2 / 2 + 0 || 82.84271247461902, 1e-6);
  near((await run('intersection_for (i = [0 : 2]) translate([i, 0, 0]) cube(4);')).volume, 2 * 4 * 4, 1e-9);
});

test('render() and group() leave the shape as it is', async () => {
  near((await run('render(convexity = 2) difference() { cube(2); cube(1); }')).volume, 7, 1e-9);
  near((await run('group() { cube(1); }')).volume, 1, 1e-9);
});

test('for (module): ranges, vectors, several variables, strings', async () => {
  near((await run('for (i = [0 : 2]) translate([i * 3, 0, 0]) cube(1);')).volume, 3, 1e-9);
  near((await run('for (p = [[0, 0], [5, 5]], z = [0, 5]) translate([p[0], p[1], z]) cube(1);')).volume, 4, 1e-9);
  assert.deepEqual(await echoes('for (c = "xy") echo(c);'), ['ECHO: "x"', 'ECHO: "y"']);
});

test('if / else statements', async () => {
  near((await run('size = 3;\nif (size > 2) cube(size); else sphere(size);')).volume, 27, 1e-9);
  near((await run('if (false) cube(5); else if (true) cube(2); else cube(1);')).volume, 8, 1e-9);
});

// ───────────────────────── surface

test('surface: .dat height maps (comments, center), PNG images (luminance, invert)', async () => {
  const dat = await withFiles('surface(file = "h.dat");');
  nearBox(box3(dat), [[0, 2], [0, 1], [-1, 3]]);
  nearBox(box3(await withFiles('surface("h.dat", center = true);')), [[-1, 1], [-0.5, 0.5], [-1, 3]]);
  const img = await withFiles('surface("h.png");');
  near(box3(img)[2][1], 100, 1e-4, 'white is 100 high');
  assert.ok(box3(await withFiles('surface("h.png", invert = true);'))[2][1] < 1, 'inverted');
  assert.ok((await withFiles('surface("nothing.dat");')).warnings.some((w) => /Can't open DAT file/.test(w)));
});

// ───────────────────────── extrusions

test('linear_extrude: height (named and first argument), center', async () => {
  near((await run('linear_extrude(10) square(2);')).volume, 40, 1e-9);
  nearBox(box3(await run('linear_extrude(height = 10, center = true) square(2);')), [[0, 2], [0, 2], [-5, 5]]);
});

test('linear_extrude: twist with slices from the reference formula, or given; convexity', async () => {
  const auto = await run('linear_extrude(height = 10, twist = 90) square(2);');
  assert.equal(auto.verts.length, (6 + 1) * 4, 'helix length 10.94 / $fs 2 → 6 slices');
  assert.equal((await run('linear_extrude(height = 10, twist = 90, slices = 3, convexity = 4) square(2);')).verts.length, 4 * 4);
  assert.equal((await run('linear_extrude(height = 10, twist = 360, $fn = 8) translate([2, 0]) square(1);')).verts.length, (8 + 1) * 4);
});

test('linear_extrude: scale number and vector', async () => {
  nearBox(box3(await run('linear_extrude(height = 10, scale = [2, 0.5]) square(2, center = true);')), [[-2, 2], [-1, 1], [0, 10]]);
  near((await run('linear_extrude(height = 3, scale = 0) square(2, center = true);')).volume, 4, 1e-6, 'a pyramid');
});

test('linear_extrude (newer): segments and the direction v', async () => {
  assert.equal((await run('linear_extrude(height = 10, segments = 8) square(2);')).verts.length, 16);
  const v = await run('linear_extrude(height = 10, v = [1, 0, 1]) square(2);');
  const k = 10 / Math.SQRT2;
  near(v.volume, 4 * k, 1e-4); nearBox(box3(v), [[0, 2 + k], [0, 2], [0, k]], 1e-4);
  nearBox(box3(await run('linear_extrude(v = [0, 3, 4]) square(2);')), [[0, 2], [0, 5], [0, 4]]);
});

test('rotate_extrude: full turn, angle, $fn, fragments of the profile radius', async () => {
  assert.equal((await run('rotate_extrude($fn = 6) translate([2, 0]) square(1);')).verts.length, 24);
  assert.equal((await run('rotate_extrude() translate([2, 0]) square(1);')).verts.length, 40);
  const quarter = await run('rotate_extrude(angle = 90, $fn = 8) translate([2, 0]) square(1);');
  assert.equal(quarter.verts.length, 12); nearBox(box3(quarter), [[0, 3], [0, 3], [0, 1]], 1e-6);
  const torus = await run('rotate_extrude($fn = 64) translate([5, 0]) circle(1, $fn = 32);');
  near(torus.volume, 2 * Math.PI * Math.PI * 5, 1.5);
  const mixed = await run('rotate_extrude() translate([-1, 0]) square([2, 1]);');
  assert.ok(mixed.warnings.some((w) => /same X coordinate sign/.test(w)));
});

test('rotate_extrude (newer): start angle', async () => {
  nearBox(box3(await run('rotate_extrude(angle = 90, start = 90, $fn = 8) translate([2, 0]) square(1);')), [[-3, 0], [0, 3], [0, 1]], 1e-5);
});

test('roof: straight skeleton and voronoi', async () => {
  near((await run('roof(method = "straight") square(4);')).volume, 4 * 4 * 2 / 3, 1e-6);
  const v = await run('roof() square(4);');
  near(v.volume, 4 * 4 * 2 / 3, 1e-6); nearBox(box3(v), [[0, 4], [0, 4], [0, 2]]);
  const ell = await run('roof(method = "straight") polygon([[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]]);');
  near(box3(ell)[2][1], 1, 1e-6, 'arms 2 wide rise to 1');
});

// ───────────────────────── import of meshes

test('import: STL (ASCII and binary), OFF, AMF, 3MF, OBJ', async () => {
  for (const f of ['t.stl', 'b.stl', 't.off', 't.amf', 't.3mf', 't.obj']) {
    const r = await withFiles(`import("${f}");`);
    near(r.volume, 1 / 6, 1e-6, f);
  }
  near((await withFiles('import(file = "t.off", convexity = 3);')).volume, 1 / 6, 1e-9);
  const missing = await withFiles('import("none.stl");');
  assert.ok(missing.warnings.some((w) => /Can't open import file 'none\.stl'/.test(w)));
});

// ───────────────────────── newer values: objects, textmetrics, fontmetrics

test('object(): from names, pairs and other objects; member access; iteration over names', async () => {
  assert.deepEqual(await echoes('o = object(a = 1, b = "x");\np = object(o, [["c", 3]], b = undef);\necho(o, o.a, o["b"], p, is_object(p), [for (k = o) k], o.nothing);'),
    ['ECHO: { a = 1; b = "x"; }, 1, "x", { a = 1; c = 3; }, true, ["a", "b"], undef']);
  assert.equal(await show('object() == object(), object(a = [1, 2]).a[1]'), 'true, 2');
});

test('textmetrics and fontmetrics', async () => {
  const r = await run('m = textmetrics("A", size = 10);\nf = fontmetrics(size = 10);\necho(is_object(m), m.size[1] > 9, m.position, m.advance[0] > 0, m.ascent, m.descent, f.font.family, f.nominal.ascent > f.nominal.descent, f.interline > 0);');
  assert.match(r.echoes[0], /^ECHO: true, true, \[0\.\d+, 0\], true, 9\.\d+, 0, "Liberation Sans", true, true$/);
  // The box textmetrics gives is the box text() draws.
  const t = box2(await run('text("A", size = 10);'));
  const m = (await run('echo(textmetrics("A", size = 10).size);')).echoes[0];
  const [w, h] = /\[(.*), (.*)\]/.exec(m).slice(1).map(Number);
  near(w, t[0][1] - t[0][0], 1e-3); near(h, t[1][1] - t[1][0], 1e-3);
  const c = (await run('echo(textmetrics("AB", halign = "center").offset[0] < 0);')).echoes[0];
  assert.equal(c, 'ECHO: true');
});

test('version() and version_num()', async () => {
  assert.equal(await show('version(), version_num(), version_num() == version()[0] * 10000 + version()[1] * 100 + version()[2]'), '[2021, 1, 0], 2.02101e+7, true');
});

test('PI and other built-in constants', async () => {
  assert.equal(await show('PI, PI == 3.14159265358979323846'), '3.14159, true');
});

// ───────────────────────── modifier characters

test('modifiers: * disables, ! shows only that object', async () => {
  near((await run('*cube(1); sphere(1, $fn = 4);')).volume, (await run('sphere(1, $fn = 4);')).volume, 1e-12);
  near((await run('!cube(1); sphere(5);')).volume, 1, 1e-9);
  near((await run('translate([5, 0, 0]) !cube(1); sphere(5);')).volume, 1, 1e-9);
});

test('modifiers: # stays in the model and is marked; % leaves the model and is marked as background (transformed)', async () => {
  const h = await run('translate([5, 0, 0]) #cube(1);');
  near(h.volume, 1, 1e-9);
  assert.equal(h.marks.length, 1); assert.equal(h.marks[0].kind, 'highlight');
  nearBox(box3(h.marks[0]), [[5, 6], [0, 1], [0, 1]]);
  const b = await run('cube(2);\ntranslate([0, 0, 10]) %sphere(1, $fn = 8);');
  near(b.volume, 8, 1e-9, 'background is not in the model');
  assert.equal(b.marks[0].kind, 'background'); assert.ok(box3(b.marks[0])[2][0] > 9);
  const cut = await run('difference() { cube(4); #translate([1, 1, -1]) cube([2, 2, 6]); }');
  near(cut.volume, 64 - 16, 1e-9, '# still cuts');
  nearBox(box3(cut.marks[0]), [[1, 3], [1, 3], [-1, 5]]);
  const only = await run('%cube(1);');
  assert.equal(only.dim, 0); assert.equal(only.marks.length, 1);
  const scaled = await run('module m() #cube(1);\nscale(2) m();');
  nearBox(box3(scaled.marks[0]), [[0, 2], [0, 2], [0, 2]]);
});

// ───────────────────────── outputs

test('the CSG tree of a program, and the result exported as STL, OFF, AMF, 3MF, SVG, DXF', async () => {
  const csg = csgTree('translate([1, 0, 0]) cube(2); sphere(1, $fn = 8);');
  assert.match(csg.text, /^multmatrix\(\[\[1, 0, 0, 1\], \[0, 1, 0, 0\], \[0, 0, 1, 0\], \[0, 0, 0, 1\]\]\) \{\n\tcube\(size = \[2, 2, 2\], center = false\);\n\}\nsphere\(\$fn = 8, \$fa = 12, \$fs = 2, r = 1\);\n$/);
  const solid = await run('cube(2);');
  for (const f of ['stl', 'off', 'amf', '3mf']) assert.ok(exportScadResult(solid, f)?.data?.length > 50, f);
  const flat = await run('square(2);');
  for (const f of ['svg', 'dxf', 'pdf']) assert.ok(exportScadResult(flat, f)?.data?.length > 50, f);
});

test('syntax errors carry the line and column', async () => {
  const r = await run('cube(1);\nsphere(2;');
  assert.match(r.error.message, /line 2, column 9/);
  assert.equal(r.error.line, 2);
});
