// CSG script workbench: objects written in the SCAD language (modules, functions, include / use of other files,
// import of STL / OFF / DXF / SVG / 3MF, surface(), text(), linear and rotate extrusions, offset, hull, minkowski,
// projection, resize, colour, $fn / $fa / $fs, customizer comments) run on the SCAD interpreter (in cad/) to a
// mesh, and — in Solid mode — turned into a kernel solid so the other workbenches can cut, fuse and measure it.
// Also hull / minkowski / resize / mirror / scale of selected shapes or meshes as parametric objects, SCAD text
// export and a customizer.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { refine } from '../core/geom.js';
import { placeShape } from '../core/placement.js';
import { rep } from '../cad/kernel.js';
import { loadManifold, loadFonts, runScad, customizerParams, writeScad, decodeScad } from '../cad/scadlang/index.js';
import { packFiles, unpackFiles } from '../cad/scad-feature.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import {
  makeMesh, placeMesh, analyseMesh, meshToSolid, inputMesh, resultMesh, hullMeshes, minkowskiMeshes, meshBounds,
  scaleMesh, mirrorMesh, toNested, rgbToHex, hexToRgb,
} from './mesh-kit.js';
import { exportSelection } from './mesh.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

export const SCAD_DEFAULT_CODE = `// CSG script (units: mm)
/* [Size] */
// Edge of the cube
size = 10; // [1:50]
// Radius of the hole
hole = 3; // [0.5:0.5:20]

difference() {
  cube(size, center = true);
  cylinder(r = hole, h = size + 2, center = true, $fn = 48);
}
`;

// ───────────────────────── running a script (remembered by its inputs)

const runs = new Map(); // key → { error?, echoes, warnings, missing, dim, mesh?, outlines?, color, shapes: Map(refine → solid) }
const remember = (key, entry) => { runs.set(key, entry); while (runs.size > 32) runs.delete(runs.keys().next().value); return entry; };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

/**
 * Runs SCAD code with customizer values and files ({ name: text | { b64 } }): { dim, mesh (local), outlines,
 * color '#rrggbb' | null, alpha, echoes, warnings, missing, error }.
 */
export async function runCode(code, { parameters = {}, files = {}, fileName = 'model.scad' } = {}) {
  const key = hash(JSON.stringify([code, parameters, files, fileName]));
  const hit = runs.get(key);
  if (hit) return hit;
  await loadManifold();
  const unpacked = unpackFiles(files ?? {});
  await loadFonts(code);
  for (const [k, v] of Object.entries(unpacked)) if (/\.scad$/i.test(k)) await loadFonts(typeof v === 'string' ? v : decodeScad(v));
  let r;
  try { r = runScad(String(code ?? ''), { files: unpacked, overrides: parameters ?? {}, fileName }); }
  catch (error) { return remember(key, { key, dim: 0, error: String(error?.message ?? error), echoes: [], warnings: [], missing: [], color: null, shapes: new Map() }); }
  const entry = { key, dim: r.dim ?? 0, echoes: (r.echoes ?? []).map(String), warnings: (r.warnings ?? []).map(String), missing: r.missing ?? [], color: null, alpha: 1, error: r.error ? String(r.error.message ?? r.error) : null, shapes: new Map() };
  for (const m of entry.missing) entry.warnings.push(`Missing file: ${m}`);
  if (Array.isArray(r.color)) { entry.color = rgbToHex(r.color); entry.alpha = r.color[3] ?? 1; }
  if (r.dim === 3) entry.mesh = makeMesh(r.verts, r.tris);
  else if (r.dim === 2) entry.outlines = r.outlines;
  return remember(key, entry);
}

/** The kernel solid of a run's mesh (made once per run and refine setting); a copy the caller may consume. */
function runSolid(entry, doRefine) {
  if (!entry.shapes.has(doRefine)) {
    let s = meshToSolid(entry.mesh);
    if (doRefine) { try { s = refine(rep(), s); } catch { /* keep it */ } }
    entry.shapes.set(doRefine, s);
  }
  return entry.shapes.get(doRefine).clone();
}

const MODE = P('Mode', 'enum', 'Solid', L('결과', 'Mode', 'CSG', { options: ['Solid', 'Mesh'], tip: { ko: 'Solid: 메시를 커널 솔리드로도 바꿉니다(불리언 등에 씀). Mesh: 메시만.', en: 'Solid: the mesh also becomes a kernel solid (for booleans and other shape tools). Mesh: the mesh only.' } }));
const REFINE = P('Refine', 'bool', false, L('다듬기', 'Refine', 'CSG'));

defineType('scad.code', {
  wb: 'scad', icon: 'scadCode', ko: 'CSG 스크립트', en: 'CSG script', base: 'Script', kind: 'shape',
  props: [
    P('Code', 'text', SCAD_DEFAULT_CODE, L('코드', 'Code', 'CSG', { tip: { ko: 'SCAD 언어로 쓴 모델', en: 'The model in the SCAD language' } })),
    P('Parameters', 'data', {}, L('사용자 정의 값', 'Customizer values', 'CSG', { hidden: true })),
    P('Files', 'data', {}, L('포함 파일', 'Included files', 'CSG', { hidden: true })),
    P('FileName', 'string', 'model.scad', L('파일 이름', 'File name', 'CSG')),
    MODE, REFINE,
    P('Echo', 'stringList', [], L('출력 (echo)', 'Echo output', 'Output', { readOnly: true })),
    P('Warnings', 'stringList', [], L('경고', 'Warnings', 'Output', { readOnly: true })),
  ],
  build: async (o, ctx) => {
    const p = o.props;
    const run = await runCode(p.Code, { parameters: p.Parameters ?? {}, files: p.Files ?? {}, fileName: p.FileName || 'model.scad' });
    // The output is shown as read-only properties (the next recompute sees them unchanged).
    p.Echo = run.echoes.slice(); p.Warnings = run.warnings.slice();
    for (const w of run.warnings) ctx.warn(w);
    if (run.error) throw codeError('scad.error', run.error);
    const extra = { echoes: run.echoes, color: run.color, alpha: run.alpha };
    if (run.dim === 2) {
      const lines = run.outlines.map((poly) => ({ points: [...poly, poly[0]].map(([x, y]) => [x, y, 0]) }));
      const at = placeMesh({ vertices: Float32Array.from(lines.flatMap((l) => l.points.flat())), triangles: new Uint32Array(0) }, p.Placement).vertices;
      let k = 0;
      for (const l of lines) l.points = l.points.map(() => { const q = [at[k], at[k + 1], at[k + 2]]; k += 3; return q; });
      ctx.warn('2D result: outlines only');
      return { lines, ...extra };
    }
    if (run.dim !== 3 || !run.mesh?.triangles.length) throw codeError('scad.empty');
    const mesh = placeMesh(run.mesh, p.Placement);
    const out = { mesh, info: analyseMesh(mesh), ...extra };
    if (p.Mode === 'Solid') out.shape = placeShape(runSolid(run, p.Refine), p.Placement);
    return out;
  },
});

// ───────────────────────── operations on meshes of other objects

/** A parametric operation of the CSG workbench on the meshes of linked objects; the result is a mesh and (Solid) a solid. */
function opType(id, { icon, ko, en, base, many = false, props = [], run }) {
  return defineType(id, {
    wb: 'scad', icon, ko, en, base, placement: false, kind: 'shape',
    props: [many ? P('Shapes', 'linkList', [], L('모양', 'Shapes', 'CSG')) : P('Source', 'link', null, L('원본', 'Source', 'CSG')), ...props, MODE, REFINE],
    children: (o) => (many ? o.props.Shapes : [o.props.Source]).filter(Boolean),
    hides: (o) => (many ? o.props.Shapes : [o.props.Source]).filter(Boolean),
    build: async (o, ctx) => {
      const names = many ? o.props.Shapes : [o.props.Source].filter(Boolean);
      if (!names.length) throw codeError('missingInput');
      const meshes = names.map((n) => inputMesh(ctx, n));
      const mesh = await run(meshes, o.props);
      const out = { mesh, info: analyseMesh(mesh) };
      const colored = ctx.result(names[0]).color;
      if (colored) out.color = colored;
      if (o.props.Mode === 'Solid') {
        let s = meshToSolid(mesh);
        if (o.props.Refine) { try { s = refine(ctx.R, s); } catch { /* keep it */ } }
        out.shape = s;
      }
      return out;
    },
  });
}

opType('scad.hull', { icon: 'scadHull', ko: '볼록 껍질', en: 'Hull', base: 'Hull', many: true, run: (meshes) => hullMeshes(meshes) });

opType('scad.minkowski', {
  icon: 'scadMinkowski', ko: '민코프스키 합', en: 'Minkowski sum', base: 'Minkowski', many: true,
  run: (meshes) => { if (meshes.length < 2) throw codeError('needTwo'); return minkowskiMeshes(meshes); },
});

opType('scad.resize', {
  icon: 'scadResize', ko: '크기 맞추기', en: 'Resize', base: 'Resize',
  props: [P('Size', 'vector', [20, 20, 20], L('새 크기 (0 = 그대로)', 'New size (0 = keep)', 'Resize')), P('Auto', 'bool', false, L('0인 축은 비례', 'Scale 0 axes proportionally', 'Resize'))],
  run: ([m], p) => {
    const b = meshBounds(m);
    const f = [0, 1, 2].map((k) => (p.Size[k] > 0 && b.size[k] > 0 ? p.Size[k] / b.size[k] : null));
    const given = f.filter((v) => v != null);
    const fill = p.Auto && given.length ? Math.max(...given) : 1;
    return scaleMesh(m, f.map((v) => v ?? fill), b.min);
  },
});

opType('scad.mirror', {
  icon: 'scadMirror', ko: 'CSG 대칭', en: 'CSG mirror', base: 'Mirror',
  props: [P('Base', 'vector', [0, 0, 0], L('평면 기준점', 'Base', 'Mirror')), P('Normal', 'vector', [1, 0, 0], L('평면 법선', 'Normal', 'Mirror'))],
  run: ([m], p) => mirrorMesh(m, p.Base, p.Normal),
});

opType('scad.scale', {
  icon: 'scadScale', ko: 'CSG 배율', en: 'CSG scale', base: 'Scale',
  props: [P('Factors', 'vector', [2, 2, 2], L('배율 (X, Y, Z)', 'Factors (X, Y, Z)', 'Scale')), P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Scale'))],
  run: ([m], p) => scaleMesh(m, p.Factors.map((v) => (Number(v) === 0 ? 1 : Number(v))), p.Center),
});

// ───────────────────────── SCAD text of objects

/** The meshes of objects (their results; shapes tessellated) as a SCAD program of polyhedra. */
export function scadTextOf(doc, names, { title = doc.label ?? 'model' } = {}) {
  const bodies = [];
  for (const n of names) {
    const r = doc.results.get(n); const o = doc.get(n);
    const m = resultMesh(r);
    if (!m || !m.triangles.length) continue;
    const { verts, tris } = toNested(m);
    const color = r.color ?? o?.view?.ShapeColor;
    bodies.push({ name: o?.label ?? n, verts, tris, color: color ? hexToRgb(color).map((v) => Math.round(v * 1000) / 1000) : undefined });
  }
  if (!bodies.length) throw codeError('noShape');
  return writeScad(bodies, { title }).replace(/MyMechanics/g, 'MyOpenCAD');
}

/** The code of a SCAD primitive picked in the "add primitive" form. */
export function primitiveCode(kind, v) {
  const fn = v.segments > 0 ? `, $fn = ${v.segments}` : '';
  switch (kind) {
    case 'cube': return `cube([${v.x}, ${v.y}, ${v.z}], center = ${v.center ? 'true' : 'false'});\n`;
    case 'sphere': return `sphere(r = ${v.radius}${fn});\n`;
    case 'cylinder': return `cylinder(h = ${v.height}, r1 = ${v.radius}, r2 = ${v.radius2 ?? v.radius}, center = ${v.center ? 'true' : 'false'}${fn});\n`;
    case 'polyhedron': return `// A pyramid; edit the points and faces\npolyhedron(\n  points = [[0, 0, 0], [${v.x}, 0, 0], [${v.x}, ${v.y}, 0], [0, ${v.y}, 0], [${v.x / 2}, ${v.y / 2}, ${v.z}]],\n  faces = [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [1, 0, 3], [2, 1, 3]]);\n`;
    case 'text': return `linear_extrude(height = ${v.height}) text(${JSON.stringify(String(v.text ?? 'Text'))}, size = ${v.size ?? 10}${fn});\n`;
    default: throw codeError('badValue', kind);
  }
}

// ───────────────────────── commands

const sel = (app) => app.selectedObjects();
const docOf = (app) => app.doc();
const resultOf = (app, n) => docOf(app)?.results?.get(n) ?? null;
const meshLike = (app) => sel(app).filter((n) => resultOf(app, n)?.mesh || app.hasShape(n));
const scadObjects = (app) => sel(app).filter((n) => docOf(app)?.get(n)?.type === 'scad.code');
const tr = (app, ko, en) => (app.lang() === 'ko' ? ko : en);
const nameOf = (made) => (typeof made === 'string' ? made : made?.name ?? null);

defineCommand('scad.add', {
  icon: 'scadAdd', ko: 'CSG 스크립트 추가', en: 'Add CSG script', tipKo: 'SCAD 언어로 모델을 쓰는 객체를 만들고 코드 편집기를 엽니다.', tipEn: 'Adds an object modelled in the SCAD language and opens the code editor.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const name = nameOf(await app.create('scad.code', { props: {}, task: false }));
    if (name) await app.editText(name, 'Code');
    return name;
  },
});

/** New scad.code objects for .scad / .csg files; the other files picked become their included files. */
export async function addScadFiles(app, files) {
  const scripts = files.filter((f) => /\.(scad|csg)$/i.test(f.name));
  const others = {};
  for (const f of files) {
    if (scripts.includes(f) && scripts.length === 1) continue;
    others[f.name.split(/[\\/]/).pop()] = /\.(scad|csg|txt|dat)$/i.test(f.name) ? decodeScad(f.bytes) : f.bytes;
  }
  const doc = docOf(app); const made = [];
  app.transact(tr(app, 'CSG 스크립트 가져오기', 'Import CSG script'), () => {
    for (const f of scripts) {
      const base = f.name.split(/[\\/]/).pop();
      const o = doc.addObject('scad.code', { props: { Code: decodeScad(f.bytes), FileName: base, Files: packFiles(others) }, label: doc.uniqueLabel(base.replace(/\.[^.]+$/, '')) });
      made.push(o.name);
    }
  });
  if (made.length) { await app.recompute(); app.select?.(made); }
  return made;
}

defineCommand('scad.import', {
  icon: 'scadImport', ko: 'SCAD 파일 가져오기', en: 'Import SCAD file', tipKo: '.scad / .csg 파일을 CSG 스크립트 객체로 가져옵니다. 함께 고른 다른 파일은 include / import 에 쓰입니다.', tipEn: 'Imports .scad / .csg files as CSG script objects; other files picked with them serve include / use / import.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: ['.scad', '.csg', '.stl', '.off', '.dxf', '.svg', '.3mf', '.amf', '.dat', '.png', '.txt'], multiple: true });
    if (!files?.length) return null;
    return addScadFiles(app, files);
  },
});

defineCommand('scad.addFiles', {
  icon: 'scadFiles', ko: '포함 파일 추가', en: 'Add included files', tipKo: '선택한 스크립트가 include / use / import 로 읽을 파일을 더합니다.', tipEn: 'Adds files the selected script reads by include / use / import.',
  enabled: (app) => scadObjects(app).length === 1,
  run: async (app) => {
    const n = scadObjects(app)[0]; const doc = docOf(app);
    const files = await app.openFiles({ multiple: true });
    if (!files?.length) return null;
    const have = { ...(doc.get(n).props.Files ?? {}) };
    const add = {};
    for (const f of files) add[f.name.split(/[\\/]/).pop()] = /\.(scad|csg|txt|dat)$/i.test(f.name) ? decodeScad(f.bytes) : f.bytes;
    app.transact(tr(app, '포함 파일 추가', 'Add included files'), () => doc.setProp(n, 'Files', { ...have, ...packFiles(add) }));
    await app.recompute();
    return Object.keys(add);
  },
});

defineCommand('scad.edit', {
  icon: 'scadEdit', ko: '코드 편집', en: 'Edit code', tipKo: '선택한 CSG 스크립트의 코드를 편집합니다.', tipEn: 'Edits the code of the selected CSG script.',
  enabled: (app) => scadObjects(app).length === 1,
  run: (app) => app.editText(scadObjects(app)[0], 'Code'),
});

/** Form fields of a script's customizer parameters (current values from Parameters). */
export function customizerFields(code, current = {}) {
  return customizerParams(code).map((p) => {
    const value = Object.prototype.hasOwnProperty.call(current, p.name) ? current[p.name] : p.value;
    const f = { key: p.name, label: p.name, tip: p.description || undefined, group: p.group, value, default: p.value };
    if (p.options) return { ...f, kind: 'enum', options: p.options };
    if (p.kind === 'number') return { ...f, kind: 'float', min: p.min, max: p.max, step: p.step };
    if (p.kind === 'bool') return { ...f, kind: 'bool' };
    if (p.kind === 'string') return { ...f, kind: 'string', maxLength: p.maxLength };
    return { ...f, kind: Array.isArray(p.value) && p.value.length === 3 && p.value.every((x) => typeof x === 'number') ? 'vector' : 'json' };
  });
}

defineCommand('scad.customizer', {
  icon: 'scadCustomizer', ko: '사용자 정의 값', en: 'Customizer', tipKo: '스크립트 맨 위의 매개변수(주석으로 범위·목록 지정)를 양식으로 바꿉니다.', tipEn: 'Edits the parameters at the top of the script (ranges and lists given in comments) in a form.',
  enabled: (app) => scadObjects(app).length === 1,
  run: async (app) => {
    const n = scadObjects(app)[0]; const doc = docOf(app); const o = doc.get(n);
    const fields = customizerFields(o.props.Code, o.props.Parameters ?? {});
    if (!fields.length) { app.notify('info', tr(app, '이 스크립트에는 사용자 정의 값이 없습니다.', 'This script has no customizer parameters.')); return null; }
    const res = await app.form({ title: `${tr(app, '사용자 정의 값', 'Customizer')} — ${o.label}`, fields });
    if (!res) return null;
    // Only values that differ from the script's own are kept.
    const values = {};
    for (const f of fields) if (f.key in res && JSON.stringify(res[f.key]) !== JSON.stringify(f.default)) values[f.key] = res[f.key];
    app.transact(tr(app, '사용자 정의 값', 'Customizer'), () => doc.setProp(n, 'Parameters', values));
    await app.recompute();
    return values;
  },
});

defineCommand('scad.export', {
  icon: 'scadExport', ko: 'SCAD로 내보내기', en: 'Export as SCAD', tipKo: '선택한 객체를 다면체(polyhedron)로 된 SCAD / CSG 글로 내보냅니다.', tipEn: 'Exports the selection as SCAD / CSG text of polyhedra.',
  enabled: (app) => meshLike(app).length >= 1,
  run: (app) => exportSelection(app, meshLike(app), ['scad', 'csg'], tr(app, 'SCAD로 내보내기', 'Export as SCAD')),
});

defineCommand('scad.refine', {
  icon: 'scadRefine', ko: '다듬기 켜기/끄기', en: 'Toggle refine', tipKo: '선택한 CSG 객체의 솔리드에서 같은 평면의 잔 면을 합칩니다.', tipEn: 'Merges coplanar facets of the selected CSG objects\' solids (refine on / off).',
  enabled: (app) => sel(app).some((n) => docOf(app)?.get(n)?.type?.startsWith('scad.')),
  run: async (app) => {
    const doc = docOf(app); const list = sel(app).filter((n) => doc.get(n)?.type?.startsWith('scad.'));
    const on = !list.every((n) => doc.get(n).props.Refine);
    app.transact(tr(app, '다듬기', 'Refine'), () => { for (const n of list) { doc.setProp(n, 'Refine', on); doc.setProp(n, 'Mode', 'Solid'); } });
    await app.recompute();
    return on;
  },
});

const PRIMITIVES = ['cube', 'sphere', 'cylinder', 'polyhedron', 'text'];
defineCommand('scad.primitive', {
  icon: 'scadPrimitive', ko: 'SCAD 기본 요소', en: 'SCAD primitive', tipKo: '정육면체·구·원기둥·다면체·글자를 SCAD 코드로 만듭니다.', tipEn: 'Adds a cube, sphere, cylinder, polyhedron or text as SCAD code.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const ko = app.lang() === 'ko';
    const names = { cube: ['정육면체', 'Cube'], sphere: ['구', 'Sphere'], cylinder: ['원기둥', 'Cylinder'], polyhedron: ['다면체', 'Polyhedron'], text: ['글자', 'Text'] };
    const res = await app.form({
      title: tr(app, 'SCAD 기본 요소', 'SCAD primitive'),
      fields: [
        { key: 'kind', kind: 'enum', label: tr(app, '종류', 'Kind'), value: 'cube', options: PRIMITIVES.map((k) => ({ value: k, label: names[k][ko ? 0 : 1] })) },
        { key: 'x', kind: 'length', label: 'X', value: 10, min: 1e-6 }, { key: 'y', kind: 'length', label: 'Y', value: 10, min: 1e-6 }, { key: 'z', kind: 'length', label: 'Z', value: 10, min: 1e-6 },
        { key: 'radius', kind: 'length', label: tr(app, '반지름', 'Radius'), value: 5, min: 1e-6 },
        { key: 'radius2', kind: 'length', label: tr(app, '위 반지름 (원기둥)', 'Top radius (cylinder)'), value: 5, min: 0 },
        { key: 'height', kind: 'length', label: tr(app, '높이', 'Height'), value: 10, min: 1e-6 },
        { key: 'center', kind: 'bool', label: tr(app, '가운데 맞춤', 'Centered'), value: false },
        { key: 'text', kind: 'string', label: tr(app, '글자', 'Text'), value: 'Text' },
        { key: 'size', kind: 'length', label: tr(app, '글자 크기', 'Text size'), value: 10, min: 1e-6 },
        { key: 'segments', kind: 'int', label: tr(app, '나눔 수 ($fn, 0 = 자동)', 'Segments ($fn, 0 = auto)'), value: 48, min: 0, max: 1024 },
      ],
    });
    if (!res) return null;
    const v = { x: 10, y: 10, z: 10, radius: 5, height: 10, segments: 48, ...res };
    const code = primitiveCode(v.kind, v);
    return nameOf(await app.create('scad.code', { props: { Code: code }, task: false, label: names[v.kind][ko ? 0 : 1] }));
  },
});

const many = { needs: (app) => meshLike(app).length >= 1, from: (app) => ({ Shapes: meshLike(app) }), hide: (p) => p.Shapes, task: false };
const one = { needs: (app) => meshLike(app).length >= 1, from: (app) => ({ Source: meshLike(app)[0] }), hide: (p) => [p.Source] };
createCommand('scad.hull', 'scad.hull', many);
createCommand('scad.minkowski', 'scad.minkowski', { ...many, needs: (app) => meshLike(app).length >= 2 });
createCommand('scad.resize', 'scad.resize', one);
createCommand('scad.mirror', 'scad.mirror', one);
createCommand('scad.scale', 'scad.scale', one);

defineWorkbench('scad', {
  icon: 'wbScad', ko: 'CSG 스크립트', en: 'CSG Script', order: 40,
  toolbars: [
    { id: 'scad.script', ko: 'CSG 스크립트', en: 'CSG script', items: ['scad.add', 'scad.edit', 'scad.primitive', '-', 'scad.import', 'scad.addFiles', 'scad.export', '-', 'scad.customizer'] },
    { id: 'scad.ops', ko: 'CSG 연산', en: 'CSG operations', items: ['scad.hull', 'scad.minkowski', 'scad.resize', { flyout: ['scad.mirror', 'scad.scale'], icon: 'scadTransforms', ko: '변환', en: 'Transforms' }, 'scad.refine'] },
  ],
  menus: [{
    id: 'scad', ko: 'CSG', en: 'CSG', items: [
      'scad.add', 'scad.edit', 'scad.primitive', '-', 'scad.import', 'scad.addFiles', 'scad.export', '-', 'scad.customizer', '-',
      { sub: { ko: 'CSG 연산', en: 'CSG operations', icon: 'scadHull', items: ['scad.hull', 'scad.minkowski', 'scad.resize', 'scad.mirror', 'scad.scale'] } },
      'scad.refine',
    ],
  }],
});

export const SCAD_LOADED = true;
