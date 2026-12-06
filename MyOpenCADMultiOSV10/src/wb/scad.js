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
import { loadManifold, loadFonts, runScad, runScadWithFiles, customizerParams, writeScad, decodeScad } from '../cad/scadlang/index.js';
import { csgTree } from '../cad/scadlang/csg-tree.js';
import { exportScadResult, SCAD_EXPORTS } from '../cad/scadlang/export.js';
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

// ───────────────────────── files outside the object (library folders, the linked file's folder)

let fileLoader = null; // (path, { dir }) → Promise<string | Uint8Array | null>
let loaderGeneration = 0;
/**
 * Lets the app read include / use / import files the object does not keep (desktop: the linked file's folder,
 * then the library folders of the settings). Bumps the generation so scripts run again.
 */
export function setScadFileLoader(fn) { fileLoader = fn; loaderGeneration++; runs.clear(); }
export const scadLoaderGeneration = () => loaderGeneration;

// ───────────────────────── preview / render state and animation time of script objects (not saved)

const views = new Map(); // object name → { t, preview, playing }
/** The view state of a script object: $t (animation time), preview (F5: $preview = true, # and % shown), playing. */
export const scadView = (name) => views.get(name) ?? { t: 0, preview: false, playing: false };
export function setScadView(name, patch) { const v = { ...scadView(name), ...patch }; views.set(name, v); return v; }

/**
 * Runs SCAD code with customizer values and files ({ name: text | { b64 } }): { dim, mesh (local), outlines,
 * color '#rrggbb' | null, alpha, echoes, warnings, missing, error, errorLine, trace, marks, raw }. Options:
 * specials ($t, $preview …), dir (the folder of the linked file: library lookups start there), force (run again).
 */
export async function runCode(code, { parameters = {}, files = {}, fileName = 'model.scad', specials = {}, dir = '', force = false } = {}) {
  const key = hash(JSON.stringify([code, parameters, files, fileName, specials, dir, loaderGeneration]));
  const hit = runs.get(key);
  if (hit && !force) return hit;
  await loadManifold();
  const unpacked = unpackFiles(files ?? {});
  await loadFonts(code);
  for (const [k, v] of Object.entries(unpacked)) if (/\.scad$/i.test(k)) await loadFonts(typeof v === 'string' ? v : decodeScad(v));
  let r;
  try {
    const src = String(code ?? '');
    if (fileLoader) {
      const loader = fileLoader;
      r = (await runScadWithFiles(src, { files: unpacked, overrides: parameters ?? {}, fileName, specials, loadFile: (p) => loader(p, { dir }) })).result;
    } else r = runScad(src, { files: unpacked, overrides: parameters ?? {}, fileName, specials });
  } catch (error) { return remember(key, { key, dim: 0, error: String(error?.message ?? error), errorLine: error?.line ?? null, trace: [], echoes: [], warnings: [], missing: [], color: null, shapes: new Map(), marks: [] }); }
  const entry = {
    key, dim: r.dim ?? 0, echoes: (r.echoes ?? []).map(String), warnings: (r.warnings ?? []).map(String), missing: r.missing ?? [], color: null, alpha: 1,
    error: r.error ? String(r.error.message ?? r.error) : null, errorLine: r.error?.line ?? null, trace: r.error?.trace ?? [], shapes: new Map(), marks: r.marks ?? [],
    raw: { dim: r.dim ?? 0, verts: r.verts, tris: r.tris, outlines: r.outlines, color: r.color },
  };
  for (const m of entry.missing) entry.warnings.push(`Missing file: ${m}`);
  if (Array.isArray(r.color)) { entry.color = rgbToHex(r.color); entry.alpha = r.color[3] ?? 1; }
  if (r.dim === 3) entry.mesh = makeMesh(r.verts, r.tris);
  else if (r.dim === 2) entry.outlines = r.outlines;
  return remember(key, entry);
}

/** The folder of a path ('' for none). */
const folderOf = (p) => { const s = String(p ?? ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i > 0 ? s.slice(0, i) : ''; };

/** runCode() with the inputs of a script object (its code, values, files, view state): what the editor shows. */
export function runObject(obj, { force = false, code = obj.props.Code } = {}) {
  const p = obj.props; const v = scadView(obj.name);
  return runCode(code, { parameters: p.Parameters ?? {}, files: p.Files ?? {}, fileName: p.FileName || 'model.scad', specials: { $t: v.t, $preview: v.preview }, dir: folderOf(p.SourcePath), force });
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
    P('SourcePath', 'string', '', L('연결된 파일', 'Linked file', 'CSG', { tip: { ko: '디스크의 .scad 파일. 파일이 바뀌면 코드를 다시 읽습니다(데스크톱).', en: 'A .scad file on disk; the code is read again when the file changes (desktop).' } })),
    P('AutoReload', 'bool', true, L('바뀌면 다시 읽기', 'Reload on change', 'CSG')),
    MODE, REFINE,
    P('Echo', 'stringList', [], L('출력 (echo)', 'Echo output', 'Output', { readOnly: true })),
    P('Warnings', 'stringList', [], L('경고', 'Warnings', 'Output', { readOnly: true })),
  ],
  // The animation time and preview state are not properties (no undo steps while playing): they key the cache.
  cacheKey: (o) => { const v = scadView(o.name); return `${v.t}|${v.preview}|${v.playing}|${loaderGeneration}`; },
  // A double-click opens the code editor (the property form where the app has none).
  onOpen: (o, app) => (app.editScadCode ? app.editScadCode(o.name) : app.openTask?.(o.name)),
  build: async (o, ctx) => {
    const p = o.props;
    const view = scadView(o.name);
    const run = await runObject(o);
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
    // Preview (F5): the # and % objects, placed, for the view to draw see-through.
    if (view.preview) out.overlays = overlaysOf(run, p.Placement);
    // While an animation plays, frames are meshes only (the solid is made when it stops).
    if (p.Mode === 'Solid' && !view.playing) out.shape = placeShape(runSolid(run, p.Refine), p.Placement);
    return out;
  },
});

/** The 3D marks of a run (# highlight, % background) as placed meshes: [{ kind, mesh }]. */
export function overlaysOf(run, placement) {
  return (run.marks ?? []).filter((m) => m.dim === 3 && m.tris?.length).map((m) => ({ kind: m.kind, mesh: placeMesh(makeMesh(m.verts, m.tris), placement) }));
}

/**
 * The result of a script object as a file: STL, OFF, AMF, 3MF (3D), SVG, DXF, PDF (2D), CSG (the CSG tree, any
 * result). Returns { data, ext, mime }.
 */
export async function exportScript(obj, format) {
  const run = await runObject(obj);
  if (run.error) throw codeError('scad.error', run.error);
  if (format === 'csg') {
    const files = unpackFiles(obj.props.Files ?? {});
    const v = scadView(obj.name);
    const t = csgTree(obj.props.Code, { readFile: (path) => files[path] ?? files[String(path).split('/').pop()] ?? null, overrides: obj.props.Parameters ?? {}, fileName: obj.props.FileName || 'model.scad', specials: { $t: v.t, $preview: false } });
    if (t.error) throw codeError('scad.error', String(t.error.message ?? t.error));
    return { data: t.text, ext: 'csg', mime: 'text/plain' };
  }
  if (!(SCAD_EXPORTS[run.raw.dim] ?? []).includes(format)) throw codeError('badValue', format);
  const out = exportScadResult(run.raw, format, { name: obj.label ?? 'model' });
  if (!out) throw codeError('scad.empty');
  return out;
}
export { SCAD_EXPORTS };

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

/** Opens the script editor of the app (the code form where there is none, as in tests). */
const openEditor = (app, name) => (app.editScadCode ? app.editScadCode(name) : app.editText(name, 'Code'));

defineCommand('scad.add', {
  icon: 'scadAdd', ko: 'CSG 스크립트 추가', en: 'Add CSG script', tipKo: 'SCAD 언어로 모델을 쓰는 객체를 만들고 코드 편집기를 엽니다.', tipEn: 'Adds an object modelled in the SCAD language and opens the code editor.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const name = nameOf(await app.create('scad.code', { props: {}, task: false }));
    if (name) await openEditor(app, name);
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
  run: (app) => openEditor(app, scadObjects(app)[0]),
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

// ───────────────────────── the script editor: preview / render, animation, export, files, help

/** The editor panel when it is open (the app gives it), and the script it edits or the selected one. */
const editorOf = (app) => app.scadEditor?.() ?? null;
const scriptOf = (app) => editorOf(app)?.name ?? scadObjects(app)[0] ?? null;
const hasScript = (app) => Boolean(app.hasDoc() && scriptOf(app));

/** Runs a script as a preview (F5: $preview true, # and % shown) or a render (F6: the full solid). */
export async function showScript(app, name, preview) {
  const doc = docOf(app);
  if (!doc?.get(name)) return null;
  setScadView(name, { preview, playing: false });
  doc.touch(name);
  await app.recompute();
  return doc.results.get(name) ?? null;
}

defineCommand('scad.preview', {
  icon: 'scadPreview', ko: '미리 보기 (F5)', en: 'Preview (F5)', key: 'F5',
  tipKo: '스크립트를 빠르게 실행해 보여 줍니다. # 는 반투명 빨강, % 는 반투명 회색으로 그리고 ! 는 그것만, * 는 빼고 보입니다.',
  tipEn: 'Runs the script quickly: # objects are drawn see-through red, % see-through grey, ! shows only that object, * leaves it out.',
  enabled: hasScript,
  run: async (app) => { const ed = editorOf(app); if (ed) return ed.preview(); return showScript(app, scriptOf(app), true); },
});

defineCommand('scad.render', {
  icon: 'scadRender', ko: '렌더 (F6)', en: 'Render (F6)', key: 'F6',
  tipKo: '스크립트를 끝까지 계산해 솔리드를 만듭니다($preview = false, 표시 기호 없음).',
  tipEn: 'Computes the script fully into a solid ($preview = false, no modifier display).',
  enabled: hasScript,
  run: async (app) => { const ed = editorOf(app); if (ed) return ed.render(); return showScript(app, scriptOf(app), false); },
});

defineCommand('scad.animate', {
  icon: 'scadAnimate', ko: '애니메이션', en: 'Animate',
  tipKo: '$t 를 FPS 와 단계 수로 바꾸며 스크립트를 움직입니다. 재생·멈춤·한 단계, 프레임을 PNG(zip)·WebM 으로 저장합니다.',
  tipEn: 'Drives $t by FPS and steps: play, pause, step, and save the frames as PNG images (zip) or a WebM video.',
  enabled: hasScript,
  run: async (app) => { const n = scriptOf(app); if (!editorOf(app)) await openEditor(app, n); return editorOf(app)?.toggleAnimate(true) ?? null; },
});

const EXPORT_NAMES = { stl: 'STL', off: 'OFF', amf: 'AMF', '3mf': '3MF', svg: 'SVG', dxf: 'DXF', pdf: 'PDF', csg: 'CSG', png: 'PNG' };
defineCommand('scad.exportResult', {
  icon: 'scadExportResult', ko: '결과 내보내기', en: 'Export result',
  tipKo: '스크립트의 결과를 STL·OFF·AMF·3MF(3D), SVG·DXF·PDF(2D), CSG 트리 또는 3D 보기 그림(PNG)으로 저장합니다.',
  tipEn: 'Saves the script\'s result as STL, OFF, AMF, 3MF (3D), SVG, DXF, PDF (2D), its CSG tree, or a PNG picture of the 3D view.',
  enabled: hasScript,
  run: async (app, context = {}) => {
    const doc = docOf(app); const name = scriptOf(app); const obj = doc.get(name);
    await editorOf(app)?.commit?.();
    const run = await runObject(obj);
    if (run.error) { app.notify('error', run.error); return null; }
    const formats = [...(SCAD_EXPORTS[run.raw.dim] ?? ['csg']), 'png'];
    let format = context.format;
    if (!format) {
      const res = await app.form({ title: `${tr(app, '결과 내보내기', 'Export result')} — ${obj.label}`, icon: 'scadExportResult', fields: [{ key: 'format', kind: 'enum', label: tr(app, '형식', 'Format'), value: formats[0], options: formats.map((f) => ({ value: f, label: EXPORT_NAMES[f] })) }] });
      if (!res) return null;
      format = res.format;
    }
    const stem = String(obj.label ?? 'model').replace(/[\\/:*?"<>|]+/g, '_');
    if (format === 'png') {
      const url = app.viewport?.captureUrl?.(undefined, undefined, 'image/png');
      if (!url) return null;
      const bin = atob(url.split(',')[1]); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return app.saveFile(`${stem}.png`, bytes, 'image/png');
    }
    const out = await exportScript(obj, format);
    return app.saveFile(`${stem}.${out.ext}`, out.data, out.mime);
  },
});

/** Library folders searched by include / use / import (after the linked file's folder), kept in this browser profile. */
const LIBRARY_KEY = 'myopencad.scad.libraryPaths';
export function libraryPaths() { try { const v = JSON.parse(globalThis.localStorage?.getItem(LIBRARY_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []; } catch { return []; } }
export function setLibraryPaths(list) { globalThis.localStorage?.setItem(LIBRARY_KEY, JSON.stringify(list.map((x) => String(x).trim()).filter(Boolean))); loaderGeneration++; runs.clear(); }

defineCommand('scad.libraryPaths', {
  icon: 'scadLibrary', ko: '라이브러리 폴더', en: 'Library folders',
  tipKo: 'include / use / import 가 파일을 찾을 폴더(한 줄에 하나). 연결된 파일의 폴더 다음에 찾습니다(데스크톱).',
  tipEn: 'Folders where include / use / import look for files (one per line), after the linked file\'s folder (desktop).',
  enabled: () => true,
  run: async (app) => {
    const res = await app.form({ title: tr(app, '라이브러리 폴더', 'Library folders'), icon: 'scadLibrary', fields: [{ key: 'paths', kind: 'text', rows: 6, label: tr(app, '폴더 (한 줄에 하나)', 'Folders (one per line)'), value: libraryPaths().join('\n') }] });
    if (!res) return null;
    setLibraryPaths(String(res.paths ?? '').split(/\r?\n/));
    if (app.hasDoc()) { for (const o of docOf(app).list()) if (o.type === 'scad.code') docOf(app).touch(o.name); await app.recompute(); }
    return libraryPaths();
  },
});

defineCommand('scad.linkFile', {
  icon: 'scadLinkFile', ko: '외부 .scad 파일 열기', en: 'Open external .scad file',
  tipKo: '디스크의 .scad 파일을 스크립트 객체로 엽니다. 다른 편집기에서 파일을 저장하면 자동으로 다시 읽고 미리 봅니다(데스크톱).',
  tipEn: 'Opens a .scad file on disk as a script object; when another editor saves the file it is read again and previewed (desktop).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    if (app.linkScadFile) return app.linkScadFile();
    const files = await app.openFiles({ accept: ['.scad'], multiple: false });
    if (!files?.length) return null;
    return addScadFiles(app, files);
  },
});

const editorCommand = (id, icon, ko, en, tipKo, tipEn, key, method) => defineCommand(id, {
  icon, ko, en, tipKo, tipEn, key, enabled: (app) => Boolean(editorOf(app)), run: (app) => editorOf(app)?.[method]?.(),
});
editorCommand('scad.find', 'scadFind', '찾기·바꾸기', 'Find and replace', '스크립트 편집기에서 글을 찾고 바꿉니다 (Ctrl+F, Ctrl+H).', 'Finds and replaces text in the script editor (Ctrl+F, Ctrl+H).', undefined, 'showFind');
editorCommand('scad.gotoLine', 'scadGotoLine', '줄로 가기', 'Go to line', '스크립트 편집기에서 줄 번호로 갑니다 (Ctrl+G).', 'Moves to a line number in the script editor (Ctrl+G).', undefined, 'gotoLine');
editorCommand('scad.toggleComment', 'scadComment', '주석 켜기/끄기', 'Toggle comment', '선택한 줄을 // 주석으로 만들거나 풉니다 (Ctrl+/).', 'Comments or uncomments the selected lines with // (Ctrl+/).', undefined, 'toggleComment');

defineCommand('scad.cheatSheet', {
  icon: 'scadCheatSheet', ko: 'SCAD 언어 요약', en: 'SCAD language cheat sheet',
  tipKo: 'SCAD 언어의 문법·모듈·함수를 예와 함께 보여 줍니다. 예를 누르면 편집기에 넣습니다.',
  tipEn: 'Shows the SCAD language — syntax, modules and functions — with examples; a click puts an example into the editor.',
  enabled: () => true,
  run: (app) => app.showScadCheatSheet?.() ?? null,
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
    { id: 'scad.script', ko: 'CSG 스크립트', en: 'CSG script', items: ['scad.add', 'scad.edit', 'scad.primitive', '-', 'scad.import', 'scad.linkFile', 'scad.addFiles', 'scad.export', '-', 'scad.customizer'] },
    { id: 'scad.run', ko: '실행', en: 'Run', items: ['scad.preview', 'scad.render', 'scad.animate', 'scad.exportResult', '-', { flyout: ['scad.find', 'scad.gotoLine', 'scad.toggleComment'], icon: 'scadEdit', ko: '편집', en: 'Editing' }, 'scad.libraryPaths', 'scad.cheatSheet'] },
    { id: 'scad.ops', ko: 'CSG 연산', en: 'CSG operations', items: ['scad.hull', 'scad.minkowski', 'scad.resize', { flyout: ['scad.mirror', 'scad.scale'], icon: 'scadTransforms', ko: '변환', en: 'Transforms' }, 'scad.refine'] },
  ],
  menus: [{
    id: 'scad', ko: 'CSG', en: 'CSG', items: [
      'scad.add', 'scad.edit', 'scad.primitive', '-', 'scad.import', 'scad.linkFile', 'scad.addFiles', 'scad.export', '-', 'scad.customizer', '-',
      'scad.preview', 'scad.render', 'scad.animate', 'scad.exportResult', '-',
      { sub: { ko: '편집기', en: 'Editor', icon: 'scadEdit', items: ['scad.find', 'scad.gotoLine', 'scad.toggleComment'] } },
      'scad.libraryPaths', 'scad.cheatSheet', '-',
      { sub: { ko: 'CSG 연산', en: 'CSG operations', icon: 'scadHull', items: ['scad.hull', 'scad.minkowski', 'scad.resize', 'scad.mirror', 'scad.scale'] } },
      'scad.refine',
    ],
  }],
});

export const SCAD_LOADED = true;
