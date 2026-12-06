// The SCAD language in the script editor, without the DOM: syntax colouring, bracket matching, comment
// toggling, automatic indentation, finding text, the lines the messages point at, and the cheat sheet.

export const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'let', 'for', 'each', 'include', 'use', 'assert', 'echo', 'intersection_for', 'assign']);
export const CONSTANTS = new Set(['true', 'false', 'undef', 'PI']);
export const MODULES = new Set([
  'cube', 'sphere', 'cylinder', 'polyhedron', 'square', 'circle', 'polygon', 'text', 'import', 'surface', 'translate', 'rotate', 'scale', 'mirror',
  'multmatrix', 'resize', 'color', 'offset', 'hull', 'minkowski', 'union', 'difference', 'intersection', 'render', 'group', 'linear_extrude',
  'rotate_extrude', 'projection', 'roof', 'children',
]);
export const FUNCTIONS = new Set([
  'abs', 'sign', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'floor', 'ceil', 'round', 'sqrt', 'exp', 'ln', 'log', 'pow', 'min', 'max',
  'norm', 'cross', 'len', 'concat', 'lookup', 'str', 'chr', 'ord', 'search', 'rands', 'version', 'version_num', 'is_undef', 'is_bool', 'is_num',
  'is_string', 'is_list', 'is_function', 'is_object', 'object', 'has_key', 'textmetrics', 'fontmetrics', 'parent_module', 'dxf_dim', 'dxf_cross',
]);

/**
 * Tokens for colouring: [{ from, to, kind }] with kind 'comment' | 'string' | 'number' | 'keyword' | 'constant' |
 * 'module' | 'function' | 'special' | 'path' | 'operator' | 'bracket' | 'ident'. Unfinished comments and
 * strings run to the end (the colouring does not fail on code being typed).
 */
export function scadTokens(text) {
  const out = []; const n = text.length; let i = 0;
  const push = (from, to, kind) => out.push({ from, to, kind });
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); const to = e < 0 ? n : e; push(i, to, 'comment'); i = to; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); const to = e < 0 ? n : e + 2; push(i, to, 'comment'); i = to; continue; }
    if (c === '"') { let j = i + 1; while (j < n && text[j] !== '"') { if (text[j] === '\\') j++; j++; } const to = Math.min(n, j + 1); push(i, to, 'string'); i = to; continue; }
    if (c === '<' && /\b(include|use)\s*$/.test(text.slice(Math.max(0, i - 12), i))) { const e = text.indexOf('>', i); const nl = text.indexOf('\n', i); if (e > 0 && (nl < 0 || e < nl)) { push(i, e + 1, 'path'); i = e + 1; continue; } }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) { const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 64)); push(i, i + m[0].length, 'number'); i += m[0].length; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^\$?[A-Za-z0-9_]*/.exec(text.slice(i, i + 256)); const w = m[0] || c;
      let kind = 'ident';
      if (w[0] === '$') kind = 'special';
      else if (KEYWORDS.has(w)) kind = 'keyword';
      else if (CONSTANTS.has(w)) kind = 'constant';
      else if (/^\s*\(/.test(text.slice(i + w.length, i + w.length + 8))) kind = MODULES.has(w) ? 'module' : FUNCTIONS.has(w) ? 'function' : 'ident';
      push(i, i + w.length, kind); i += w.length; continue;
    }
    if ('()[]{}'.includes(c)) { push(i, i + 1, 'bracket'); i++; continue; }
    if ('+-*/%^<>=!&|?:#'.includes(c)) { push(i, i + 1, 'operator'); i++; continue; }
    i++;
  }
  return out;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The code as HTML lines for the colouring layer: one string per line (spans of class `tok-<kind>`), the
 * matched brackets (positions) and the find hits ([from, to]) marked.
 */
export function highlightLines(text, { brackets = null, hits = [] } = {}) {
  const tokens = scadTokens(text);
  // Character classes: a token kind for each character, then extra marks.
  const kinds = new Array(text.length).fill(null);
  for (const t of tokens) for (let k = t.from; k < t.to; k++) kinds[k] = t.kind;
  const extra = new Array(text.length).fill('');
  if (brackets) for (const b of brackets) if (b != null && b >= 0 && b < text.length) extra[b] += ' tok-match';
  for (const [a, b] of hits) for (let k = a; k < b && k < text.length; k++) extra[k] += ' tok-hit';
  const lines = []; let cur = ''; let open = null;
  const close = () => { if (open !== null) { cur += '</span>'; open = null; } };
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (ch === '\n') { close(); lines.push(cur); cur = ''; continue; }
    const cls = `${kinds[k] ? `tok-${kinds[k]}` : ''}${extra[k]}`.trim();
    if (cls !== open) { close(); if (cls) { cur += `<span class="${cls}">`; open = cls; } }
    cur += ch === '\t' ? '  ' : esc(ch);
  }
  close(); lines.push(cur);
  return lines;
}

/** Positions of code (not comments or strings) — bracket matching skips the others. */
function codeMask(text) {
  const mask = new Uint8Array(text.length).fill(1);
  for (const t of scadTokens(text)) if (t.kind === 'comment' || t.kind === 'string' || t.kind === 'path') mask.fill(0, t.from, t.to);
  return mask;
}

/** The bracket at or just before `pos` and its partner: [a, b] (b = -1 when it has none), or null. */
export function matchBracket(text, pos) {
  const PAIRS = { '(': ')', '[': ']', '{': '}' }; const BACK = { ')': '(', ']': '[', '}': '{' };
  const mask = codeMask(text);
  let at = -1;
  if (pos < text.length && (PAIRS[text[pos]] || BACK[text[pos]]) && mask[pos]) at = pos;
  else if (pos > 0 && (PAIRS[text[pos - 1]] || BACK[text[pos - 1]]) && mask[pos - 1]) at = pos - 1;
  if (at < 0) return null;
  const c = text[at]; const forward = Boolean(PAIRS[c]); const want = forward ? PAIRS[c] : BACK[c];
  let depth = 0;
  for (let k = at + (forward ? 1 : -1); k >= 0 && k < text.length; k += forward ? 1 : -1) {
    if (!mask[k]) continue;
    if (text[k] === c) depth++;
    else if (text[k] === want) { if (depth === 0) return forward ? [at, k] : [k, at]; depth--; }
  }
  return forward ? [at, -1] : [-1, at];
}

/** Line start offsets. */
const lineStart = (text, pos) => text.lastIndexOf('\n', pos - 1) + 1;

/**
 * // on the lines of the selection: all commented → uncommented, else commented (at the smallest indent).
 * Returns { text, start, end } (the selection kept on the same code).
 */
export function toggleComment(text, start, end) {
  const from = lineStart(text, start);
  let to = text.indexOf('\n', end > start && text[end - 1] === '\n' ? end - 1 : end); if (to < 0) to = text.length;
  const lines = text.slice(from, to).split('\n');
  const code = lines.filter((l) => l.trim());
  const all = code.length > 0 && code.every((l) => /^\s*\/\//.test(l));
  const indent = Math.min(...code.map((l) => /^\s*/.exec(l)[0].length), Infinity);
  let delta0 = 0; let delta = 0;
  const out = lines.map((l, k) => {
    if (!l.trim()) return l;
    let r;
    if (all) { const m = /^(\s*)\/\/ ?/.exec(l); r = m[1] + l.slice(m[0].length); }
    else r = `${l.slice(0, indent)}// ${l.slice(indent)}`;
    if (k === 0) delta0 = r.length - l.length;
    delta += r.length - l.length;
    return r;
  });
  const next = text.slice(0, from) + out.join('\n') + text.slice(to);
  return { text: next, start: Math.max(from, start + delta0), end: Math.max(from, end + delta) };
}

/** What Enter inserts at `pos`: a new line with the indent of this one, one step more after { ( [ . */
export function newlineIndent(text, pos, unit = '  ') {
  const from = lineStart(text, pos);
  const line = text.slice(from, pos);
  const indent = /^[ \t]*/.exec(line)[0];
  const opens = /[{([]\s*$/.test(line);
  return `\n${indent}${opens ? unit : ''}`;
}

/** The indent a line gets when a closing } is typed on an empty line (one step less), or null. */
export function dedentForClose(text, pos, unit = '  ') {
  const from = lineStart(text, pos);
  const before = text.slice(from, pos);
  if (!/^[ \t]+$/.test(before)) return null;
  return before.endsWith(unit) ? before.slice(0, -unit.length) : before.replace(/[ \t]$/, '');
}

/** Every place `query` occurs: [[from, to]] (case-insensitive unless asked). */
export function findAll(text, query, { caseSensitive = false } = {}) {
  if (!query) return [];
  const hay = caseSensitive ? text : text.toLowerCase(); const needle = caseSensitive ? query : query.toLowerCase();
  const out = []; let k = hay.indexOf(needle);
  while (k >= 0) { out.push([k, k + needle.length]); k = hay.indexOf(needle, k + Math.max(1, needle.length)); }
  return out;
}

/** The offset of the start of line `n` (1-based, clamped). */
export function lineOffset(text, n) {
  let k = 0;
  for (let line = 1; line < n; line++) { const e = text.indexOf('\n', k); if (e < 0) return k; k = e + 1; }
  return k;
}
/** The 1-based line and column of an offset. */
export function lineCol(text, pos) { const before = text.slice(0, pos); const line = (before.match(/\n/g) ?? []).length + 1; return { line, col: pos - lineStart(text, pos) + 1 }; }

/**
 * The lines the messages of a run point at, for the gutter: [{ line, kind: 'error' | 'warning', text }].
 * Only messages about the script itself count (not those in included files).
 */
export function messageLines(run, fileName = 'model.scad') {
  const out = [];
  const own = (file) => !file || file === fileName;
  for (const w of run?.warnings ?? []) {
    const m = /in file (.+), line (\d+)$/.exec(w) ?? /\(line (\d+)(?:, column \d+)?\)/.exec(w);
    if (!m) continue;
    const file = m.length > 2 ? m[1] : null; const line = Number(m[m.length - 1]);
    if (own(file)) out.push({ line, kind: 'warning', text: w });
  }
  if (run?.error) {
    const m = /in file (.+), line (\d+)$/.exec(run.error) ?? /\(line (\d+)(?:, column \d+)?\)/.exec(run.error);
    const line = run.errorLine ?? (m ? Number(m[m.length - 1]) : null);
    const file = m && m.length > 2 ? m[1] : null;
    if (line && own(file)) out.push({ line, kind: 'error', text: String(run.error).replace(/^scad\.error: /, '') });
  }
  return out;
}

// ───────────────────────── the cheat sheet

const I = (code, ko, en) => ({ code, ko, en });
/** The language on one page: sections of examples with what they do (Korean and English). */
export const CHEAT_SHEET = [
  { ko: '문법', en: 'Syntax', items: [
    I('size = 10;', '변수 (마지막 대입이 쓰임)', 'variable (the last assignment wins)'),
    I('module part(w = 5) { cube(w); }', '모듈 정의', 'module definition'),
    I('function area(r) = PI * r * r;', '함수 정의', 'function definition'),
    I('f = function(x) x * 2;', '함수 값 (클로저)', 'function value (closure)'),
    I('include <lib.scad>', '파일을 그대로 넣음 (변수·도형 포함)', 'inserts a file as it is (variables and shapes too)'),
    I('use <lib.scad>', '파일의 모듈·함수만 가져옴', 'imports only the file\'s modules and functions'),
    I('// note   /* block */', '주석', 'comments'),
  ] },
  { ko: '상수·연산자', en: 'Constants and operators', items: [
    I('undef  true  false  PI', '값 없음, 참·거짓, 원주율', 'no value, booleans, pi'),
    I('a + b - c * d / e % f', '산술 (벡터·행렬도)', 'arithmetic (vectors and matrices too)'),
    I('2 ^ 10', '거듭제곱', 'exponent'),
    I('a < b  a == b  a != b', '비교', 'comparison'),
    I('a && b  a || b  !a', '논리', 'logic'),
    I('c ? a : b', '조건 연산자', 'conditional operator'),
  ] },
  { ko: '특수 변수', en: 'Special variables', items: [
    I('$fn = 64;', '원의 나눔 수 (0이면 $fa·$fs)', 'circle fragments (0: use $fa and $fs)'),
    I('$fa = 12; $fs = 2;', '최소 각도·최소 길이', 'minimum angle and size of a fragment'),
    I('rotate($t * 360) cube(5);', '$t: 애니메이션 시간 0…1', '$t: animation time 0…1'),
    I('if ($preview) %cube(20);', '$preview: 미리 보기(F5)면 참', '$preview: true in a preview (F5)'),
    I('echo($vpr, $vpt, $vpd, $vpf);', '보기 회전·이동·거리·화각', 'view rotation, translation, distance, field of view'),
    I('echo($children, $parent_modules);', '자식 수, 모듈 깊이', 'number of children, module depth'),
  ] },
  { ko: '표시 기호', en: 'Modifier characters', items: [
    I('*cube(5);', '끄기', 'disable'),
    I('!cube(5);', '이것만 보기', 'show only this'),
    I('#cube(5);', '강조 (반투명 빨강)', 'highlight (see-through red)'),
    I('%cube(5);', '배경 (반투명 회색, 모델에서 빠짐)', 'background (see-through grey, left out of the model)'),
  ] },
  { ko: '2D', en: '2D', items: [
    I('circle(r = 5);', '원 (d = 지름)', 'circle (d = diameter)'),
    I('square([10, 5], center = true);', '사각형', 'rectangle'),
    I('polygon([[0, 0], [10, 0], [0, 8]]);', '다각형 (paths 로 구멍)', 'polygon (holes through paths)'),
    I('text("Hi", size = 10, font = "Liberation Sans:style=Bold", halign = "center");', '글자 (valign, spacing, direction, language, script)', 'text (valign, spacing, direction, language, script)'),
    I('import("plan.svg", dpi = 96);', 'DXF / SVG 가져오기 (layer, center)', 'import DXF / SVG (layer, center)'),
    I('projection(cut = true) sphere(5);', '3D → 2D 투영·단면', '3D → 2D projection or section'),
  ] },
  { ko: '3D', en: '3D', items: [
    I('sphere(r = 5);', '구', 'sphere'),
    I('cube([10, 5, 2], center = true);', '직육면체', 'box'),
    I('cylinder(h = 10, r1 = 5, r2 = 2);', '원기둥·원뿔 (d, d1, d2, center)', 'cylinder or cone (d, d1, d2, center)'),
    I('polyhedron(points = [[0, 0, 0], [5, 0, 0], [0, 5, 0], [0, 0, 5]], faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]);', '다면체', 'polyhedron'),
    I('import("part.stl");', 'STL·OFF·AMF·3MF·OBJ 가져오기', 'import STL, OFF, AMF, 3MF, OBJ'),
    I('linear_extrude(height = 10, twist = 90, scale = 0.5) square(5);', '돌출 (center, slices, segments, v)', 'extrusion (center, slices, segments, v)'),
    I('rotate_extrude(angle = 270) translate([5, 0]) circle(1);', '회전 (angle, start)', 'revolution (angle, start)'),
    I('surface(file = "height.png", center = true);', '높이 지도 (.dat, PNG, invert)', 'height map (.dat, PNG, invert)'),
    I('roof(method = "straight") square(10);', '지붕 (straight / voronoi)', 'roof (straight / voronoi)'),
  ] },
  { ko: '변환', en: 'Transformations', items: [
    I('translate([10, 0, 0]) cube(5);', '이동', 'move'),
    I('rotate([0, 0, 45]) cube(5);', '회전 (rotate(a, v) 도)', 'rotate (rotate(a, v) too)'),
    I('scale([2, 1, 1]) cube(5);', '배율', 'scale'),
    I('resize([20, 0, 0], auto = true) sphere(5);', '크기 맞추기', 'resize'),
    I('mirror([1, 0, 0]) cube(5);', '대칭', 'mirror'),
    I('multmatrix([[1, 0, 0.5, 0], [0, 1, 0, 0], [0, 0, 1, 0]]) cube(5);', '행렬 변환', 'matrix transformation'),
    I('color("red", 0.5) cube(5);', '색 (이름, #rrggbb, [r, g, b, a])', 'colour (names, #rrggbb, [r, g, b, a])'),
    I('offset(r = 1) square(5);', '2D 오프셋 (delta, chamfer)', '2D offset (delta, chamfer)'),
    I('hull() { sphere(2); translate([10, 0, 0]) sphere(2); }', '볼록 껍질', 'convex hull'),
    I('minkowski() { cube(5); sphere(1); }', '민코프스키 합', 'Minkowski sum'),
  ] },
  { ko: '불리언', en: 'Booleans', items: [
    I('union() { cube(5); sphere(4); }', '합치기', 'union'),
    I('difference() { cube(5); sphere(4); }', '빼기', 'difference'),
    I('intersection() { cube(5); sphere(4); }', '교집합', 'intersection'),
    I('intersection_for (a = [0, 45]) rotate(a) square(10, center = true);', '반복 교집합', 'intersection over a loop'),
    I('render() difference() { cube(5); sphere(4); }', '미리 계산', 'computed in full'),
  ] },
  { ko: '목록', en: 'Lists', items: [
    I('v = [1, 2, 3]; e = v[0]; x = p.x;', '목록·색인·.x .y .z', 'list, index, .x .y .z'),
    I('[for (i = [0 : 2 : 10]) i * i]', '목록 만들기 (범위 [시작 : 간격 : 끝])', 'list comprehension (range [begin : step : end])'),
    I('[for (i = [0 : 5]) if (i % 2 == 0) i else -i]', '조건', 'condition'),
    I('[each [1, 2], 3]', '펼치기', 'flatten'),
    I('[for (i = 0; i < 5; i = i + 1) i]', 'C 형식 반복', 'C-style loop'),
    I('[let (r = 2) for (a = [0 : 90 : 270]) [r * cos(a), r * sin(a)]]', 'let 과 함께', 'with let'),
  ] },
  { ko: '흐름', en: 'Flow control', items: [
    I('for (i = [0 : 3]) translate([i * 10, 0, 0]) cube(5);', '반복', 'loop'),
    I('if (big) cube(10); else cube(5);', '조건', 'condition'),
    I('let (w = 5) cube(w);', '지역 변수', 'local variables'),
    I('assert(w > 0, "w must be positive");', '검사 (실패하면 멈춤)', 'check (stops when it fails)'),
    I('echo("w = ", w);', '보고서에 출력', 'print to the report'),
    I('module row() for (i = [0 : $children - 1]) translate([i * 10, 0, 0]) children(i);', '자식 (children(), children([a : b]))', 'children (children(), children([a : b]))'),
  ] },
  { ko: '형식 검사', en: 'Type tests', items: [
    I('is_undef(x)  is_bool(x)  is_num(x)  is_string(x)', '값의 종류', 'kind of a value'),
    I('is_list(x)  is_function(x)  is_object(x)', '목록·함수·객체', 'list, function, object'),
  ] },
  { ko: '함수', en: 'Functions', items: [
    I('concat([1], [2, 3])  len(v)', '목록 잇기·길이', 'join lists, length'),
    I('lookup(1.5, [[1, 10], [2, 20]])', '표에서 보간', 'interpolate in a table'),
    I('str("w=", w)  chr(65)  ord("A")', '글자로·코드 글자', 'to text, character codes'),
    I('search("a", "banana", 0)', '찾기', 'search'),
    I('o = object(a = 1, b = 2); o.a', '객체와 멤버', 'objects and members'),
    I('textmetrics("Hi", size = 10).size  fontmetrics().interline', '글자 크기 재기', 'measure text'),
    I('version()  version_num()  parent_module(0)', '버전·부모 모듈', 'version, parent module'),
  ] },
  { ko: '수학', en: 'Mathematics', items: [
    I('abs  sign  floor  round  ceil  min  max', '반올림·최소·최대 (min([…]) 도)', 'rounding, minimum, maximum (min([…]) too)'),
    I('sin(30)  cos  tan  asin  acos  atan  atan2(y, x)', '삼각함수 (도)', 'trigonometry (degrees)'),
    I('sqrt  pow  exp  ln  log', '거듭제곱·로그', 'powers and logarithms'),
    I('norm([3, 4])  cross(a, b)', '벡터 길이·외적', 'vector length, cross product'),
    I('rands(0, 1, 3, 42)', '난수 (씨앗)', 'random numbers (seed)'),
  ] },
];
