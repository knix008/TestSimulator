// The last BIM commands: generic components and conversions to BIM classes, cutting by a plane, closing holes in
// element shells, structures on every axis crossing and along picked edges, bars that follow a sketch, IFC
// classification / quantities / materials / BREP flag written to IFC files, tables of IFC elements and of windows,
// a trash folder, glue / unclone / ungroup / reorder, nudging the selection with the keyboard, a preflight check,
// a project set-up in one dialog, plan views per level, comparing the model with an IFC file, an IFC snapshot of
// the document (convert, diff, expand, make project), a component library, set-up, welcome and tutorial.
// Loaded after arch-more.js (through parity-more.js).
import { defineType, P, typeOf, TYPES } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { placeShape, normalizePlacement, applyPoint, applyVector, compose, rotationMatrix, axisAngleOf, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, IDENTITY } from '../core/placement.js';
import { measureShape, brepText, shapeFromBrepText, polygonFace, prism } from '../core/geom.js';
import { defineCommand, COMMANDS, WORKBENCHES } from './registry.js';
import { addProps } from './parity-util.js';
import { shapeChains } from './arch-geom.js';
import { hostFrame, hostBox, GROUP_TYPES, NON_ELEMENT_TYPES } from './arch-types.js';
import { workingPlane } from './draft-geom.js';
import { SNAP } from './draft-snap.js';
import { groupsOf } from './draft-more.js';
import { readPartFile } from './assembly.js';
import { SHEET_TYPE, setCells } from './spreadsheet.js';
import { newPage, addToPage } from './techdraw.js';
import { writeIfc, parseStep, readIfc, IFC_EXPORT_HOOKS, IFC_SCHEMAS, isIfcGuid } from '../io/ifc.js';
import { stemOf } from '../io/formats.js';
import { STORAGE_KEY } from '../domain/settings.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];
const objOf = (app, n) => app.doc()?.get(n) ?? null;
const resultOf = (app, n) => app.doc()?.results.get(n) ?? null;
const hasDoc = (app) => app.hasDoc();
const shapeOf = (app, n) => resultOf(app, n)?.shape ?? null;
const facts = (R, shape, extra = {}) => { const m = measureShape(R, shape); return { volume: m.volume, area: m.area, box: m.box, ...extra }; };
const solidCount = (shape) => { try { return shape?.solids?.length ?? 0; } catch { return 0; } };
const isElement = (o) => Boolean(o) && o.type.startsWith('arch.') && !GROUP_TYPES.has(o.type) && !NON_ELEMENT_TYPES.has(o.type) && typeOf(o.type)?.kind !== 'group';

/** IFC classes offered for generic components, conversions and the elements table. */
export const IFC_CLASSES = ['IfcBuildingElementProxy', 'IfcWall', 'IfcColumn', 'IfcBeam', 'IfcSlab', 'IfcRoof', 'IfcStair', 'IfcRailing', 'IfcCovering', 'IfcPlate',
  'IfcDoor', 'IfcWindow', 'IfcFurnishingElement', 'IfcMember', 'IfcFooting'];

const CLASS_KO = { IfcBuildingElementProxy: '일반 요소', IfcWall: '벽', IfcColumn: '기둥', IfcBeam: '보', IfcSlab: '슬래브', IfcRoof: '지붕', IfcStair: '계단', IfcRailing: '난간',
  IfcCovering: '마감', IfcPlate: '판', IfcDoor: '문', IfcWindow: '창', IfcFurnishingElement: '가구·설비', IfcMember: '부재', IfcFooting: '기초' };
/** The IFC class names with a Korean word in front (the class name itself stays, it is the file's word). */
export const IFC_CLASS_LABELS = Object.fromEntries(IFC_CLASSES.map((c) => [c, { ko: `${CLASS_KO[c]} (${c})`, en: c }]));

// ───────────────────────── more properties on the IFC elements

const IFC_TYPES = [...new Set(['arch.wall', 'arch.structure', 'arch.window', 'arch.door', 'arch.roof', 'arch.floor', 'arch.ceiling', 'arch.panel', 'arch.stairs', 'arch.railing',
  'arch.equipment', 'arch.space', 'arch.element', 'arch.curtainWall', 'arch.pipe', 'arch.frame', 'arch.truss', 'arch.fence', 'arch.clone', 'arch.rebar', 'arch.helicalRebar'])].filter((id) => typeOf(id));
for (const id of IFC_TYPES) {
  addProps(id,
    P('IfcClass', 'string', '', L('IFC 분류 (비우면 종류대로)', 'IFC class (empty: by kind)', 'IFC')),
    P('Classification', 'string', '', L('분류 코드 (체계: 코드 이름)', 'Classification (system: code name)', 'IFC')),
    P('IfcQuantities', 'stringList', [], L('IFC 수량 (Length·Width·Height·Area·Volume)', 'IFC quantities (Length, Width, Height, Area, Volume)', 'IFC')),
    P('IfcBrep', 'bool', false, L('IFC 로 면 경계(BREP)로 내보내기', 'Export to IFC as a faceted BREP', 'IFC')),
  );
  if (!typeOf(id).propMap.has('Material')) addProps(id, P('Material', 'string', '', L('재료', 'Material', 'IFC')));
}

// ───────────────────────── classification systems

/** Built-in classification codes: system → [[code, ko, en]]. Any other code can be typed. */
export const CLASSIFICATIONS = {
  'Uniclass 2015': [['EF_25_10', '벽', 'Walls'], ['EF_20_05', '기초', 'Foundations'], ['EF_30_20', '바닥', 'Floors'], ['EF_30_10', '지붕', 'Roofs'], ['EF_35_10', '계단', 'Stairs'],
    ['Pr_20_85_08', '콘크리트 기둥', 'Concrete columns'], ['Pr_20_85_16', '철골 보', 'Steel beams'], ['Pr_30_59_98', '창', 'Windows'], ['Pr_30_59_24', '문', 'Doors'], ['Pr_40_50_28', '가구', 'Furniture']],
  'OmniClass 21': [['21-02 10 10', '외벽', 'Exterior walls'], ['21-03 10 10', '내벽', 'Interior partitions'], ['21-01 10', '기초', 'Foundations'], ['21-02 30', '지붕', 'Roofs'], ['21-03 20', '계단', 'Stairs']],
  'OmniClass 23': [['23-17 11 00', '문', 'Doors'], ['23-17 13 00', '창', 'Windows'], ['23-21 21 00', '가구', 'Furniture'], ['23-13 35 11', '기둥', 'Columns']],
  MasterFormat: [['03 30 00', '현장 타설 콘크리트', 'Cast-in-place concrete'], ['04 20 00', '조적', 'Unit masonry'], ['05 12 00', '구조용 철골', 'Structural steel framing'], ['08 11 00', '금속 문', 'Metal doors and frames'],
    ['08 50 00', '창', 'Windows'], ['09 21 16', '석고 보드', 'Gypsum board assemblies'], ['12 50 00', '가구', 'Furniture']],
};
/** "System: Code Name" → { system, code, name } (null when empty). */
export function parseClassification(text) {
  const m = /^\s*([^:]+?)\s*:\s*(\S+(?: \d\d)*(?:\s\d\d)*)\s*(.*)$/.exec(String(text ?? ''));
  if (!m) return null;
  return { system: m[1], code: m[2].trim(), name: m[3].trim() };
}

// ───────────────────────── what goes into IFC files: classifications, materials, quantities

/** The quantities of an element result (lengths in mm, area in m², volume in m³). */
export function elementQuantities(result) {
  const size = result?.info?.box?.size ?? [0, 0, 0];
  const [a, b] = [Math.max(size[0], size[1]), Math.min(size[0], size[1])];
  return { Length: a, Width: b, Height: size[2], Area: (result?.info?.area ?? 0) / 1e6, Volume: (result?.info?.volume ?? 0) / 1e9 };
}
IFC_EXPORT_HOOKS.push(({ w, doc, productIds, guid, oh, ifc4, list, ENUM, stepString, stepReal }) => {
  const systems = new Map(); const byRef = new Map(); const byMaterial = new Map();
  for (const [name, pid] of productIds) {
    const o = doc.get(name);
    const c = parseClassification(o?.props?.Classification);
    if (c) {
      if (!systems.has(c.system)) systems.set(c.system, w.add('IFCCLASSIFICATION', ifc4 ? ['$', '$', '$', stepString(c.system), '$', '$', '$'] : ['$', '$', '$', stepString(c.system)]));
      const key = `${c.system}|${c.code}`;
      if (!byRef.has(key)) byRef.set(key, { ref: w.add('IFCCLASSIFICATIONREFERENCE', ifc4 ? ['$', stepString(c.code), c.name ? stepString(c.name) : '$', systems.get(c.system), '$', '$'] : ['$', stepString(c.code), c.name ? stepString(c.name) : '$', systems.get(c.system)]), ids: [] });
      byRef.get(key).ids.push(pid);
    }
    const mat = String(o?.props?.Material ?? '').trim();
    if (mat) { if (!byMaterial.has(mat)) byMaterial.set(mat, []); byMaterial.get(mat).push(pid); }
    const want = (o?.props?.IfcQuantities ?? []).filter(Boolean);
    if (want.length) {
      const q = elementQuantities(doc.results.get(name));
      const items = want.filter((k) => k in q).map((k) => {
        const kind = k === 'Area' ? 'IFCQUANTITYAREA' : k === 'Volume' ? 'IFCQUANTITYVOLUME' : 'IFCQUANTITYLENGTH';
        return w.add(kind, [stepString(k), '$', '$', stepReal(q[k]), ...(ifc4 ? ['$'] : [])]);
      });
      if (items.length) {
        const set = w.add('IFCELEMENTQUANTITY', [guid(`qto/${name}`), oh, stepString('Qto_MyOpenCAD'), '$', '$', list(items)]);
        w.add('IFCRELDEFINESBYPROPERTIES', [guid(`qtodef/${name}`), oh, '$', '$', list([pid]), set]);
      }
    }
  }
  for (const [key, { ref, ids }] of byRef) w.add('IFCRELASSOCIATESCLASSIFICATION', [guid(`class/${key}`), oh, '$', '$', list(ids), ref]);
  for (const [mat, ids] of byMaterial) {
    const m = w.add('IFCMATERIAL', ifc4 ? [stepString(mat), '$', '$'] : [stepString(mat)]);
    w.add('IFCRELASSOCIATESMATERIAL', [guid(`mat/${mat}`), oh, '$', '$', list(ids), m]);
  }
  void ENUM;
});

// ───────────────────────── a generic component (any shape as a BIM element)

defineType('arch.component', {
  wb: 'arch', icon: 'archComponent', ko: 'BIM 구성 요소', en: 'BIM component', base: 'Component',
  tipKo: '어떤 모양이든 IFC 분류와 재료를 가진 건물 요소로 만듭니다.', tipEn: 'Any shape as a building element with an IFC class and a material.',
  props: [
    P('Base', 'link', null, L('모양', 'Base', 'Component')),
    P('IfcClass', 'enum', 'IfcBuildingElementProxy', L('IFC 분류', 'IFC class', 'IFC', { options: IFC_CLASSES, optionLabels: IFC_CLASS_LABELS })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    if (!o.props.Base) throw codeError('missingInput', 'Base');
    const shape = placeShape(ctx.shape(o.props.Base), o.props.Placement);
    return { shape, info: facts(ctx.R, shape), ifc: { cls: o.props.IfcClass || 'IfcBuildingElementProxy' } };
  },
});
for (const p of ['Classification', 'IfcQuantities', 'IfcBrep']) { const src = typeOf('arch.wall').propMap.get(p); if (src) addProps('arch.component', src); }
addProps('arch.component', P('IfcProperties', 'text', '', L('IFC 속성 (Pset.이름=값 줄마다)', 'IFC properties (Pset.Name=Value per line)', 'IFC')));

/** Makes components of the selected shapes (hiding them): one per shape, of the given IFC class. */
async function makeComponents(app, cls, label) {
  const shapes = sel(app).filter((n) => app.hasShape(n) && !isElement(objOf(app, n)));
  if (!shapes.length) { app.notify?.('info', T(app, '모양이 있는 객체(BIM 요소 아님)를 고르세요.', 'Select objects with a shape (not BIM elements).')); return null; }
  const made = app.transact(label, (doc) => shapes.map((n) => {
    const c = doc.addObject('arch.component', { label: doc.uniqueLabel(doc.get(n).label), props: { Base: n, IfcClass: cls } });
    doc.setView(n, 'Visibility', false);
    return c.name;
  }));
  await app.recompute?.();
  app.select?.(made);
  return made;
}
defineCommand('arch.component', {
  icon: 'archComponent', ko: 'BIM 구성 요소', en: 'Component', tipKo: '고른 모양을 IFC 분류·재료가 있는 일반 건물 요소로 만듭니다.', tipEn: 'Makes generic building elements (with an IFC class and material) of the selected shapes.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => app.hasShape(n)),
  run: (app) => makeComponents(app, 'IfcBuildingElementProxy', 'arch.component'),
});

/** BIM conversion targets: label → IFC class. */
export const CONVERT_TARGETS = { Wall: 'IfcWall', Column: 'IfcColumn', Beam: 'IfcBeam', Slab: 'IfcSlab', Roof: 'IfcRoof', Equipment: 'IfcFurnishingElement', Proxy: 'IfcBuildingElementProxy' };
const CONVERT_LABELS = { Wall: ['벽', 'Wall'], Column: ['기둥', 'Column'], Beam: ['보', 'Beam'], Slab: ['슬래브', 'Slab'], Roof: ['지붕', 'Roof'], Equipment: ['설비·가구', 'Equipment'], Proxy: ['일반 요소', 'Generic element'] };
defineCommand('bim.convert', {
  icon: 'bimConvert', ko: 'BIM 종류로 바꾸기', en: 'Convert to BIM type', tipKo: '고른 솔리드를 벽·기둥·보·슬래브·지붕·설비 같은 BIM 종류의 요소로 바꿉니다.', tipEn: 'Turns the selected solids into BIM elements of a kind: wall, column, beam, slab, roof, equipment.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => app.hasShape(n)),
  run: async (app) => {
    const v = await app.form({ ko: 'BIM 종류로 바꾸기', en: 'Convert to BIM type', icon: 'bimConvert', fields: [
      { key: 'kind', kind: 'enum', ko: '종류', en: 'Type', value: 'Wall', options: Object.keys(CONVERT_TARGETS).map((k) => ({ value: k, ko: CONVERT_LABELS[k][0], en: CONVERT_LABELS[k][1] })) },
    ] });
    if (!v) return null;
    return makeComponents(app, CONVERT_TARGETS[v.kind], 'bim.convert');
  },
});

// ───────────────────────── cut by a plane

defineType('arch.cutPlane', {
  wb: 'arch', icon: 'archCutPlane', ko: '자르는 평면', en: 'Cut plane', base: 'CutPlane', placement: false,
  tipKo: '요소에서 평면 한쪽을 잘라 내는 반공간(빼는 구성 요소)', tipEn: 'The half space on one side of a plane, cut from an element (a subtraction)',
  props: [
    P('Origin', 'vector', [0, 0, 0], L('평면 위의 점', 'Point on the plane', 'Cut plane')),
    P('Normal', 'vector', [0, 0, 1], L('평면 법선', 'Plane normal', 'Cut plane')),
    P('Side', 'enum', 'Front', L('잘라 낼 쪽', 'Side cut away', 'Cut plane', { options: ['Front', 'Behind'], optionLabels: { Front: { ko: '법선 쪽', en: 'Along the normal' }, Behind: { ko: '반대쪽', en: 'Against the normal' } } })),
    P('Size', 'length', 100000, L('크기', 'Size', 'Cut plane', { min: 1 })),
  ],
  view: { Visibility: false },
  build: (o, ctx) => {
    const n = vnorm(o.props.Normal); const c = o.props.Origin; const S = Number(o.props.Size) || 100000;
    const x = vnorm(Math.abs(n[2]) < 0.9 ? vcross([0, 0, 1], n) : vcross([1, 0, 0], n)); const y = vcross(n, x);
    const corner = (a, b) => vadd(c, vadd(vscale(x, a * S), vscale(y, b * S)));
    const face = polygonFace(ctx.R, [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
    const shape = prism(ctx.R, face, vscale(n, o.props.Side === 'Behind' ? -S : S));
    return { shape, info: { normal: n } };
  },
});
/** The plane of a pick: a planar face ({ origin, normal }) or a section plane object. */
function planeOfPick(app, s) {
  const o = objOf(app, s.obj);
  if (o?.type === 'arch.sectionPlane') { const pl = normalizePlacement(o.props.Placement); return { origin: pl.base, normal: applyVector(pl, [0, 0, 1]) }; }
  if (!/^Face\d+$/.test(s.sub ?? '')) return null;
  const face = subElement(shapeOf(app, s.obj), s.sub);
  if (!face) return null;
  try {
    const p = s.point ?? (() => { const q = face.center; return [q.x, q.y, q.z]; })();
    const n = face.normalAt(); return { origin: p, normal: [n.x, n.y, n.z] };
  } catch { return null; }
}
defineCommand('arch.cutPlane', {
  icon: 'archCutPlane', ko: '평면으로 자르기', en: 'Cut with plane', tipKo: '요소와 평면(면 하나나 단면 평면)을 고르면 평면 한쪽을 잘라 냅니다(빼는 구성 요소로 남아 되돌릴 수 있음).', tipEn: 'Select elements and a plane (a face or a section plane): the part on one side is cut away (kept as a subtraction).',
  enabled: (app) => hasDoc(app) && (app.selection?.() ?? []).length >= 2,
  run: async (app) => {
    const picks = app.selection?.() ?? [];
    const planePick = [...picks].reverse().find((s) => planeOfPick(app, s));
    const plane = planePick ? planeOfPick(app, planePick) : null;
    const hosts = [...new Set(picks.filter((s) => s !== planePick && s.obj !== planePick?.obj).map((s) => s.obj))].filter((n) => 'Subtractions' in (objOf(app, n)?.props ?? {}));
    if (!plane || !hosts.length) { app.notify?.('info', T(app, 'BIM 요소와, 마지막에 평면(평평한 면이나 단면 평면)을 고르세요.', 'Select BIM elements and, last, a plane (a flat face or a section plane).')); return null; }
    const v = await app.form({ ko: '평면으로 자르기', en: 'Cut with plane', icon: 'archCutPlane', fields: [
      { key: 'side', kind: 'enum', ko: '잘라 낼 쪽', en: 'Side cut away', value: 'Front', options: [{ value: 'Front', ko: '법선 쪽', en: 'Along the normal' }, { value: 'Behind', ko: '반대쪽', en: 'Against the normal' }] },
    ] });
    if (!v) return null;
    const made = app.transact('arch.cutPlane', (doc) => hosts.map((h) => {
      const box = doc.results.get(h)?.info?.box;
      const size = box ? Math.max(1000, 4 * Math.hypot(...box.size)) : 100000;
      const cut = doc.addObject('arch.cutPlane', { label: doc.uniqueLabel(T(app, '자르는 평면', 'CutPlane')), props: { Origin: plane.origin, Normal: plane.normal, Side: v.side, Size: size } });
      doc.setProp(h, 'Subtractions', [...(doc.get(h).props.Subtractions ?? []), cut.name]);
      return cut.name;
    }));
    await app.recompute?.();
    return made;
  },
});

// ───────────────────────── close holes in element shells

/** Closes the open boundaries of a shape's faces with new faces and makes a solid of it (null: nothing to close). */
export function closeShellHoles(R, shape) {
  const oc = R.getOC();
  const faces = shape.faces ?? [];
  if (!faces.length) return null;
  const sew = new oc.BRepBuilderAPI_Sewing(1e-4, true, true, true, false);
  for (const f of faces) sew.Add(f.wrapped);
  sew.Perform(new oc.Message_ProgressRange());
  const free = [];
  for (let i = 1; i <= sew.NbFreeEdges(); i++) free.push(R.cast(sew.FreeEdge(i)));
  const sewn = R.cast(sew.SewedShape());
  sew.delete();
  if (!free.length) return null;
  // Chain the free edges into closed loops by their ends.
  const P = (p) => [p.x, p.y, p.z];
  const ends = free.map((e) => [P(e.startPoint), P(e.endPoint)]);
  const near = (a, b) => vlen(vsub(a, b)) < 1e-3;
  const used = new Set(); const loops = [];
  for (let i = 0; i < free.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    const loop = [free[i]]; const start = ends[i][0]; let tip = ends[i][1];
    for (let guard = 0; guard < free.length && !near(tip, start); guard++) {
      const j = ends.findIndex((e, k) => !used.has(k) && (near(e[0], tip) || near(e[1], tip)));
      if (j < 0) break;
      used.add(j); loop.push(free[j]); tip = near(ends[j][0], tip) ? ends[j][1] : ends[j][0];
    }
    if (near(tip, start)) loops.push(loop);
  }
  const patches = [];
  for (const loop of loops) {
    const wire = R.assembleWire(loop);
    let face = null;
    try { face = R.makeFace(wire); } catch { face = null; }
    if (!face) { try { face = R.makeNonPlanarFace(wire); } catch { face = null; } }
    if (face) patches.push(face);
  }
  if (!patches.length) return null;
  const sew2 = new oc.BRepBuilderAPI_Sewing(1e-4, true, true, true, false);
  sew2.Add(sewn.wrapped);
  for (const f of patches) sew2.Add(f.wrapped);
  sew2.Perform(new oc.Message_ProgressRange());
  const shell = R.cast(sew2.SewedShape());
  sew2.delete();
  const shells = shell.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL ? [shell] : (shell.shells ?? []);
  let solid = R.makeSolid(shells);
  try { if (R.measureVolume(solid) < 0) solid = R.cast(solid.wrapped.Reversed()); } catch { /* keep */ }
  return { solid, closed: patches.length };
}
defineCommand('arch.closeHoles', {
  icon: 'archCloseHoles', ko: '구멍 막기', en: 'Close holes', tipKo: '고른 요소의 열린 경계(빠진 면)를 새 면으로 막아 솔리드로 만듭니다.', tipEn: 'Closes the open boundaries (missing faces) of the selected elements with new faces, making them solid.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => app.hasShape(n)),
  run: async (app) => {
    const R = app.R(); let closed = 0; const made = [];
    for (const n of sel(app).filter((x) => app.hasShape(x))) {
      const out = closeShellHoles(R, shapeOf(app, n));
      if (!out) continue;
      const o = objOf(app, n);
      const cls = resultOf(app, n)?.ifc?.cls ?? 'IfcBuildingElementProxy';
      made.push(app.transact('arch.closeHoles', (doc) => {
        const e = doc.addObject('arch.element', { label: doc.uniqueLabel(o.label), props: { Brep: brepText(R, out.solid), IfcClass: cls, Source: o.label } });
        doc.setView(n, 'Visibility', false);
        return e.name;
      }));
      closed += out.closed;
    }
    await app.recompute?.();
    if (!made.length) { app.notify?.('info', T(app, '막을 구멍이 없습니다.', 'There are no holes to close.')); return null; }
    app.select?.(made);
    app.notify?.('success', T(app, `구멍 ${closed}개를 막았습니다.`, `Closed ${closed} holes.`));
    return made;
  },
});

// ───────────────────────── remove shape: a box-like element back to parametric sizes

/** Parametric replacement of a box-like element: { type, props } (null when it is not a box). */
export function parametricOfBox(box, volume, cls) {
  const [sx, sy, sz] = box.size;
  if (!(sx > 0 && sy > 0 && sz > 0) || Math.abs(volume - sx * sy * sz) > 0.01 * sx * sy * sz) return null;
  const [x0, y0, z0] = box.min;
  if (cls === 'IfcWall' || cls === 'IfcSlab' || cls === 'IfcBuildingElementProxy' ? cls === 'IfcWall' : false) {
    return sx >= sy
      ? { type: 'arch.wall', props: { Length: sx, Width: sy, Height: sz, Align: 'Center', Placement: { base: [x0, y0 + sy / 2, z0], axis: [0, 0, 1], angle: 0 } } }
      : { type: 'arch.wall', props: { Length: sy, Width: sx, Height: sz, Align: 'Center', Placement: { base: [x0 + sx / 2, y0, z0], axis: [0, 0, 1], angle: 90 } } };
  }
  return { type: 'arch.structure', props: { Role: 'Column', Profile: 'Rectangular', Width: sx, Depth: sy, Length: sz, Placement: { base: [x0 + sx / 2, y0 + sy / 2, z0], axis: [0, 0, 1], angle: 0 } } };
}
defineCommand('arch.removeShape', {
  icon: 'archRemoveShape', ko: '모양 떼어 내기', en: 'Remove shape', tipKo: '가져온 상자 모양 요소를 길이·너비·높이로 정해지는 매개변수 요소(벽·기둥)로 바꿉니다.', tipEn: 'Replaces box-shaped imported elements with parametric ones (walls, columns) set by length, width and height.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => objOf(app, n)?.type === 'arch.element'),
  run: async (app) => {
    const made = []; let skipped = 0;
    for (const n of sel(app).filter((x) => objOf(app, x)?.type === 'arch.element')) {
      const r = resultOf(app, n);
      const spec = r?.info?.box ? parametricOfBox(r.info.box, r.info.volume ?? 0, objOf(app, n).props.IfcClass) : null;
      if (!spec) { skipped++; continue; }
      made.push(app.transact('arch.removeShape', (doc) => {
        const o = doc.get(n);
        const e = doc.addObject(spec.type, { label: doc.uniqueLabel(o.label), props: { ...spec.props, Material: o.props.Material ?? '' } });
        doc.removeObjects([n]);
        return e.name;
      }));
    }
    await app.recompute?.();
    if (skipped) app.notify?.('info', T(app, `상자 모양이 아닌 요소 ${skipped}개는 그대로 두었습니다.`, `${skipped} elements are not boxes and were left as they are.`));
    if (made.length) app.select?.(made);
    return made;
  },
});

// ───────────────────────── select non-solid, toggle BREP flag, toggle additions / subtractions

export function nonSolidElements(doc) {
  return doc.list().filter((o) => isElement(o) && !['arch.axis', 'arch.grid', 'arch.sectionPlane', 'arch.schedule', 'arch.profile', 'arch.panelCut', 'arch.panelSheet', 'arch.cutPlane'].includes(o.type))
    .filter((o) => { const r = doc.results.get(o.name); return r && !r.error && (r.shape || r.mesh) && (!solidCount(r.shape) || !((r.info?.volume ?? 0) > 1e-6)); }).map((o) => o.name);
}
defineCommand('arch.selectNonSolid', {
  icon: 'archSelectNonSolid', ko: '솔리드 아닌 요소 고르기', en: 'Select non-solid elements', tipKo: '닫힌 솔리드가 아닌(면·메시만 있는) BIM 요소를 모두 고릅니다.', tipEn: 'Selects every BIM element that is not a closed solid (faces or meshes only).',
  enabled: hasDoc,
  run: async (app) => {
    await app.recompute?.();
    const found = nonSolidElements(app.doc());
    app.select?.(found);
    app.notify?.(found.length ? 'warning' : 'success', found.length ? T(app, `솔리드가 아닌 요소 ${found.length}개를 골랐습니다.`, `Selected ${found.length} non-solid elements.`) : T(app, '모든 요소가 솔리드입니다.', 'Every element is solid.'));
    return found;
  },
});
const brepable = (app) => sel(app).filter((n) => 'IfcBrep' in (objOf(app, n)?.props ?? {}));
defineCommand('arch.toggleBrep', {
  icon: 'archToggleBrep', ko: 'IFC BREP 표시 켜기·끄기', en: 'Toggle IFC BREP flag', tipKo: '고른 요소를 IFC 로 내보낼 때 돌출 모양 대신 면 경계(BREP)로 쓰게 하거나 되돌립니다.', tipEn: 'Makes the selected elements go to IFC as faceted boundaries (BREP) instead of extrusions, or back.',
  enabled: (app) => hasDoc(app) && brepable(app).length > 0,
  checked: (app) => { const b = brepable(app); return b.length > 0 && b.every((n) => objOf(app, n).props.IfcBrep); },
  run: (app) => {
    const names = brepable(app); const on = !names.every((n) => objOf(app, n).props.IfcBrep);
    app.transact('arch.toggleBrep', (doc) => { for (const n of names) doc.setProp(n, 'IfcBrep', on); });
    return on;
  },
});
const subsOf = (o) => [...(o?.props?.Additions ?? []), ...(o?.props?.Subtractions ?? [])];
defineCommand('arch.toggleSubs', {
  icon: 'archToggleSubs', ko: '더한·뺀 구성 요소 보이기', en: 'Toggle subcomponents', tipKo: '고른 요소에 더하거나 뺀 구성 요소를 한 번에 보이거나 숨깁니다.', tipEn: 'Shows or hides the additions and subtractions of the selected elements at once.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => subsOf(objOf(app, n)).length),
  run: (app) => {
    const doc = app.doc();
    const names = [...new Set(sel(app).flatMap((n) => subsOf(objOf(app, n))))].filter((n) => doc.get(n));
    const show = names.some((n) => doc.get(n).view?.Visibility === false);
    app.transact('arch.toggleSubs', (d) => { for (const n of names) d.setView(n, 'Visibility', show); });
    return show;
  },
});

// ───────────────────────── IFC properties in a spreadsheet

const IFC_SHEET_HEAD = { A1: 'Object', B1: 'Property', C1: 'Value' };
/** Rows [object, Pset.Name, value] of the IFC properties of elements. */
export function ifcPropertyRows(doc, names) {
  const rows = [];
  for (const n of names) {
    const text = String(doc.get(n)?.props?.IfcProperties ?? '');
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes('='));
    if (!lines.length) rows.push([n, '', '']);
    for (const l of lines) { const i = l.indexOf('='); rows.push([n, l.slice(0, i).trim(), l.slice(i + 1).trim()]); }
  }
  return rows;
}
/** The IFC properties written in a spreadsheet made by the command: object → text. */
export function ifcPropertiesFromCells(cells) {
  const get = (c) => String(cells?.[c]?.content ?? '').trim();
  if (get('A1') !== 'Object' || get('B1') !== 'Property') return null;
  const out = new Map();
  for (let r = 2; r < 100000; r++) {
    const obj = get(`A${r}`);
    if (!obj && !get(`B${r}`)) { if (!get(`A${r + 1}`)) break; continue; }
    if (!out.has(obj)) out.set(obj, []);
    if (get(`B${r}`)) out.get(obj).push(`${get(`B${r}`)}=${get(`C${r}`)}`);
  }
  return new Map([...out].map(([k, v]) => [k, v.join('\n')]));
}
defineCommand('arch.ifcSpreadsheet', {
  icon: 'archIfcSpreadsheet', ko: 'IFC 속성 표', en: 'IFC properties spreadsheet', tipKo: '고른(없으면 모든) 요소의 IFC 속성을 스프레드시트로 만듭니다. 그 표를 고르고 다시 누르면 고친 값이 요소로 들어갑니다.', tipEn: 'Puts the IFC properties of the selected (or all) elements in a spreadsheet; with that sheet selected, pressing it again writes the edited values back.',
  enabled: hasDoc,
  run: async (app) => {
    const doc = app.doc();
    const sheet = sel(app).find((n) => objOf(app, n)?.type === SHEET_TYPE && ifcPropertiesFromCells(objOf(app, n).props.Cells));
    if (sheet) {
      const map = ifcPropertiesFromCells(objOf(app, sheet).props.Cells);
      let n = 0;
      app.transact('arch.ifcSpreadsheet', (d) => { for (const [obj, text] of map) if (d.get(obj) && 'IfcProperties' in d.get(obj).props) { d.setProp(obj, 'IfcProperties', text); n++; } });
      app.notify?.('success', T(app, `요소 ${n}개의 IFC 속성을 고쳤습니다.`, `Updated the IFC properties of ${n} elements.`));
      return n;
    }
    const names = (sel(app).length ? sel(app) : doc.list().map((o) => o.name)).filter((n) => 'IfcProperties' in (doc.get(n)?.props ?? {}));
    if (!names.length) { app.notify?.('info', T(app, 'IFC 속성이 있는 요소가 없습니다.', 'There are no elements with IFC properties.')); return null; }
    const rows = ifcPropertyRows(doc, names);
    const name = app.transact('arch.ifcSpreadsheet', (d) => {
      const s = d.addObject(SHEET_TYPE, { label: d.uniqueLabel(T(app, 'IFC 속성', 'IFC properties')) });
      const cells = { ...IFC_SHEET_HEAD };
      rows.forEach(([o, k, v], i) => { cells[`A${i + 2}`] = o; if (k) cells[`B${i + 2}`] = k; if (v) cells[`C${i + 2}`] = v; });
      setCells(d, s.name, cells);
      return s.name;
    });
    app.openSheet?.(name);
    return name;
  },
});

// ───────────────────────── bars that follow a sketch

const rebarDef = typeOf('arch.rebar');
if (rebarDef && !rebarDef.customAdded) {
  rebarDef.customAdded = true;
  addProps('arch.rebar', P('Base', 'link', null, L('철근 모양 (스케치·선)', 'Bar shape (sketch, wire)', 'Rebar', { tip: { ko: '모양이 «사용자 모양» 일 때 철근이 따라가는 선', en: 'The line the bars follow when the shape is Custom' } })));
  const shape = rebarDef.propMap.get('Shape');
  if (shape && !shape.options.includes('Custom')) {
    shape.options.push('Custom');
    if (shape.optionLabels) shape.optionLabels.Custom = { ko: '사용자 모양 (스케치)', en: 'Custom (sketch)' };
  }
  const build = rebarDef.build;
  rebarDef.build = (o, ctx) => {
    const p = o.props;
    if (p.Shape !== 'Custom') return build(o, ctx);
    if (!p.Base) throw codeError('missingInput', 'Base');
    const bars = customBars(ctx, p);
    const props = { ...p, Host: null, Paths: bars };
    const out = build({ ...o, props }, ctx);
    for (const k of ['BarCount', 'TotalLength', 'Weight']) p[k] = props[k];
    return out;
  };
}
/** The bars of a custom rebar: the base's lines, copied along the host's axis by spacing or count. */
export function customBars(ctx, p) {
  const chains = shapeChains(ctx.shape(p.Base));
  if (!chains.length) throw codeError('noWire', p.Base);
  let step = [0, 0, 0]; let count = 1;
  if (p.Host) {
    const frame = hostFrame(ctx.doc, p.Host);
    const box = hostBox(ctx.shape(p.Host), frame);
    const k = { X: 0, Y: 1, Z: 2 }[String(p.Direction)[0]] ?? 0;
    const axis = applyVector(frame, [0, 0, 0].map((_, i) => (i === k ? 1 : 0)));
    const room = Math.max(0, (box?.size?.[k] ?? 0) - 2 * (p.Cover ?? 0) - p.Diameter);
    count = p.Distribution === 'Count' ? Math.max(1, p.Count) : Math.max(1, Math.floor(room / Math.max(1, p.Spacing)) + 1);
    const gap = p.Distribution === 'Count' ? (count > 1 ? room / (count - 1) : 0) : p.Spacing;
    step = vscale(axis, gap);
  }
  const bars = [];
  for (let i = 0; i < count; i++) for (const c of chains) bars.push({ points: c.points.map((q) => vadd(q, vscale(step, i))), closed: c.closed });
  return bars;
}
defineCommand('arch.rebarCustom', {
  icon: 'archRebarCustom', ko: '스케치 모양 철근', en: 'Custom rebar', tipKo: '스케치(선)와 담을 부재를 고르면 스케치 모양의 철근을 부재 방향으로 간격마다 놓습니다.', tipEn: 'Select a sketch (wire) and a host member: bars of the sketch’s shape are placed along the member at a spacing.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => app.hasShape(n) && !isElement(objOf(app, n))),
  run: async (app) => {
    const base = sel(app).find((n) => app.hasShape(n) && !isElement(objOf(app, n)));
    const host = sel(app).find((n) => ['arch.structure', 'arch.wall', 'arch.floor', 'arch.panel', 'arch.element'].includes(objOf(app, n)?.type)) ?? null;
    const name = app.transact('arch.rebarCustom', (doc) => {
      const r = doc.addObject('arch.rebar', { label: doc.uniqueLabel(T(app, '철근', 'Rebar')), props: { Shape: 'Custom', Base: base, Host: host, Direction: 'Z', Distribution: 'Spacing', Spacing: 150 } });
      doc.setView(base, 'Visibility', false);
      return r.name;
    });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});

// ───────────────────────── structures: on every axis crossing, along picked edges

/** The straight axis lines of axis and axis-system results. */
export const axisLines = (result) => (result?.lines ?? []).filter((l) => l.points?.length === 2).map((l) => l.points);
/** Where lines cross (in plan, at the first line's height), each crossing once. */
export function lineIntersections(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [a, b] = lines[i]; const [c, d] = lines[j];
      const r = [b[0] - a[0], b[1] - a[1]]; const s = [d[0] - c[0], d[1] - c[1]];
      const den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
      const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
      if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
      const p = [a[0] + t * r[0], a[1] + t * r[1], a[2] + t * (b[2] - a[2])];
      if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6)) out.push(p);
    }
  }
  return out;
}
defineType('arch.structuralSystem', {
  wb: 'arch', icon: 'archStructuralSystem', ko: '구조 체계', en: 'Structural system', base: 'StructuralSystem', placement: false,
  tipKo: '기둥 하나를 축선이 만나는 곳마다 놓은 구조', tipEn: 'A structure placed at every crossing of axes',
  props: [
    P('Structure', 'link', null, L('놓을 구조 부재', 'Structure', 'Structural system', { linkTypes: ['arch.structure', 'arch.component', 'arch.element'] })),
    P('Axes', 'linkList', [], L('축선', 'Axes', 'Structural system', { linkTypes: ['arch.axis', 'arch.grid'] })),
  ],
  build: (o, ctx) => {
    if (!o.props.Structure) throw codeError('missingInput', 'Structure');
    const lines = o.props.Axes.flatMap((a) => axisLines(ctx.result(a)));
    const points = lineIntersections(lines);
    if (!points.length) throw codeError('badValue', 'no axis crossing');
    const src = ctx.doc.get(o.props.Structure);
    const at = applyPoint(src?.props?.Placement ?? IDENTITY, [0, 0, 0]);
    const base = ctx.shape(o.props.Structure);
    const copies = points.map((p) => base.clone().translate([p[0] - at[0], p[1] - at[1], 0]));
    const shape = copies.length === 1 ? copies[0] : ctx.R.makeCompound(copies);
    return { shape, info: facts(ctx.R, shape, { count: copies.length }), ifc: { cls: ctx.result(o.props.Structure)?.ifc?.cls ?? 'IfcColumn' } };
  },
});
defineCommand('arch.structuralSystem', {
  icon: 'archStructuralSystem', ko: '구조 체계', en: 'Structural system', tipKo: '구조 부재(기둥) 하나와 축선·축 체계를 고르면 축선이 만나는 곳마다 그 부재를 놓습니다.', tipEn: 'Select a structure (a column) and axes: copies of it go on every crossing of the axes.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => ['arch.axis', 'arch.grid'].includes(objOf(app, n)?.type)) && sel(app).some((n) => ['arch.structure', 'arch.component', 'arch.element'].includes(objOf(app, n)?.type)),
  run: async (app) => {
    const axes = sel(app).filter((n) => ['arch.axis', 'arch.grid'].includes(objOf(app, n)?.type));
    const structure = sel(app).find((n) => ['arch.structure', 'arch.component', 'arch.element'].includes(objOf(app, n)?.type));
    const name = app.transact('arch.structuralSystem', (doc) => {
      const s = doc.addObject('arch.structuralSystem', { label: doc.uniqueLabel(T(app, '구조 체계', 'StructuralSystem')), props: { Structure: structure, Axes: axes } });
      doc.setView(structure, 'Visibility', false);
      return s.name;
    });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});
/** The straight segments of the selected edges (or of whole selected line objects). */
function pickedSegments(app) {
  const segs = [];
  for (const s of app.selection?.() ?? []) {
    const shape = shapeOf(app, s.obj);
    if (!shape) continue;
    const edges = /^Edge\d+$/.test(s.sub ?? '') ? [subElement(shape, s.sub)] : isElement(objOf(app, s.obj)) ? [] : (shape.edges ?? []);
    for (const e of edges.filter(Boolean)) { const a = e.startPoint; const b = e.endPoint; segs.push([[a.x, a.y, a.z], [b.x, b.y, b.z]]); }
  }
  return segs.filter(([a, b]) => vlen(vsub(b, a)) > 1e-6);
}
defineCommand('arch.structuresFromSelection', {
  icon: 'archStructuresFromSel', ko: '모서리마다 구조 부재', en: 'Structures from selection', tipKo: '고른 모서리(또는 선 객체의 모서리)마다 따로 구조 부재를 만듭니다: 세로는 기둥, 나머지는 보.', tipEn: 'Makes one structure per selected edge (or per edge of selected line objects): upright ones are columns, the rest beams.',
  enabled: (app) => hasDoc(app) && (app.selection?.() ?? []).length > 0,
  run: async (app) => {
    const segs = pickedSegments(app);
    if (!segs.length) { app.notify?.('info', T(app, '모서리나 선 객체를 고르세요.', 'Select edges or line objects.')); return null; }
    const made = app.transact('arch.structuresFromSelection', (doc) => segs.map(([a, b]) => {
      const line = doc.addObject('draft.wire', { label: doc.uniqueLabel(T(app, '부재 축', 'MemberAxis')), props: { Points: [a, b], Closed: false } });
      doc.setView(line.name, 'Visibility', false);
      const upright = Math.abs(vnorm(vsub(b, a))[2]) > 0.99;
      return doc.addObject('arch.structure', { label: doc.uniqueLabel(upright ? T(app, '기둥', 'Column') : T(app, '보', 'Beam')), props: { Base: line.name, Role: upright ? 'Column' : 'Beam' } }).name;
    }));
    await app.recompute?.();
    app.select?.(made);
    return made;
  },
});

// ───────────────────────── trash, glue, unclone, ungroup, reorder, reset clone colours, rewire

const trashOf = (doc) => doc.list().find((o) => o.type === 'app.group' && o.props.BimTrash) ?? null;
addProps('app.group', P('BimTrash', 'bool', false, L('휴지통', 'Trash', 'Base', { hidden: true })));
defineCommand('bim.trash', {
  icon: 'bimTrash', ko: '휴지통으로', en: 'Move to trash', tipKo: '고른 객체를 지우지 않고 숨긴 휴지통 그룹으로 옮깁니다(휴지통 비우기로 지움).', tipEn: 'Moves the selected objects into a hidden trash group instead of deleting them (Empty trash deletes them).',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => !objOf(app, n)?.props?.BimTrash),
  run: (app) => {
    const names = sel(app).filter((n) => !objOf(app, n)?.props?.BimTrash);
    app.transact('bim.trash', (doc) => {
      let t = trashOf(doc);
      if (!t) t = doc.addObject('app.group', { label: doc.uniqueLabel(T(app, '휴지통', 'Trash')), props: { Group: [], BimTrash: true } });
      for (const g of groupsOf(doc)) if (g.name !== t.name && g.props.Group.some((x) => names.includes(x))) doc.setProp(g.name, 'Group', g.props.Group.filter((x) => !names.includes(x)));
      doc.setProp(t.name, 'Group', [...new Set([...t.props.Group, ...names])]);
      for (const n of names) doc.setView(n, 'Visibility', false);
    });
    app.select?.([]);
    return names;
  },
});
defineCommand('bim.emptyTrash', {
  icon: 'bimEmptyTrash', ko: '휴지통 비우기', en: 'Empty trash', tipKo: '휴지통 그룹에 든 객체를 모두 지웁니다(되돌리기 가능).', tipEn: 'Deletes every object in the trash group (can be undone).',
  enabled: (app) => hasDoc(app) && Boolean(trashOf(app.doc())?.props.Group.length),
  run: async (app) => {
    const doc = app.doc(); const t = trashOf(doc);
    const names = [...t.props.Group];
    app.transact('bim.emptyTrash', (d) => { d.setProp(t.name, 'Group', []); d.removeObjects(names.filter((n) => d.get(n))); });
    await app.recompute?.();
    return names.length;
  },
});
defineCommand('bim.glue', {
  icon: 'bimGlue', ko: '하나로 붙이기', en: 'Glue', tipKo: '고른 모양들을 합쳐 매개변수 없는 요소 하나로 만들고 원래 객체는 지웁니다.', tipEn: 'Fuses the selected shapes into one static element and deletes the originals.',
  enabled: (app) => hasDoc(app) && sel(app).filter((n) => app.hasShape(n)).length >= 2,
  run: async (app) => {
    const R = app.R(); const names = sel(app).filter((n) => app.hasShape(n));
    let shape = null;
    for (const n of names) { const s = shapeOf(app, n).clone(); shape = shape ? shape.fuse(s) : s; }
    const cls = resultOf(app, names[0])?.ifc?.cls ?? 'IfcBuildingElementProxy';
    const name = app.transact('bim.glue', (doc) => {
      const e = doc.addObject('arch.element', { label: doc.uniqueLabel(doc.get(names[0]).label), props: { Brep: brepText(R, shape), IfcClass: cls } });
      doc.removeObjects(names);
      return e.name;
    });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});
const CLONE_TYPES = new Set(['arch.clone', 'draft.clone', 'pd.clone']);
const cloneSource = (o) => o?.props?.Source ?? o?.props?.Objects?.[0] ?? o?.props?.BaseFeature ?? null;
defineCommand('bim.unclone', {
  icon: 'bimUnclone', ko: '복제 풀기', en: 'Unclone', tipKo: '고른 복제를 원본과의 연결이 끊긴 독립된 사본으로 바꿉니다.', tipEn: 'Turns the selected clones into independent copies (no longer tied to their originals).',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => CLONE_TYPES.has(objOf(app, n)?.type)),
  run: async (app) => {
    const R = app.R(); const made = [];
    for (const n of sel(app).filter((x) => CLONE_TYPES.has(objOf(app, x)?.type))) {
      const o = objOf(app, n); const src = objOf(app, cloneSource(o));
      const plain = src && 'Placement' in src.props && (o.props.Scale == null || o.props.Scale === 1 || (Array.isArray(o.props.Scale) && o.props.Scale.every((k) => k === 1)));
      made.push(app.transact('bim.unclone', (doc) => {
        let e;
        if (plain) {
          e = doc.addObject(src.type, { label: doc.uniqueLabel(o.label), props: { ...JSON.parse(JSON.stringify(src.props)), Placement: compose(normalizePlacement(o.props.Placement ?? IDENTITY), normalizePlacement(src.props.Placement)) }, view: { ...(src.view ?? {}), Visibility: true } });
        } else {
          e = doc.addObject('arch.element', { label: doc.uniqueLabel(o.label), props: { Brep: brepText(R, shapeOf(app, n)), IfcClass: resultOf(app, n)?.ifc?.cls ?? 'IfcBuildingElementProxy' } });
        }
        doc.removeObjects([n]);
        return e.name;
      }));
    }
    await app.recompute?.();
    app.select?.(made);
    return made;
  },
});
defineCommand('bim.resetCloneColors', {
  icon: 'bimResetCloneColors', ko: '복제 색 되돌리기', en: 'Reset clone colours', tipKo: '고른(없으면 모든) 복제의 색·투명도를 원본과 같게 되돌립니다.', tipEn: 'Gives the selected (or all) clones the colour and transparency of their originals again.',
  enabled: (app) => hasDoc(app) && app.doc().list().some((o) => CLONE_TYPES.has(o.type)),
  run: (app) => {
    const doc = app.doc();
    const clones = (sel(app).length ? sel(app).map((n) => doc.get(n)) : doc.list()).filter((o) => CLONE_TYPES.has(o?.type));
    let n = 0;
    app.transact('bim.resetCloneColors', (d) => {
      for (const c of clones) {
        const src = d.get(cloneSource(c));
        if (!src) continue;
        for (const k of ['ShapeColor', 'LineColor', 'Transparency']) if (src.view?.[k] !== undefined) d.setView(c.name, k, src.view[k]);
        n++;
      }
    });
    return n;
  },
});
defineCommand('bim.ungroup', {
  icon: 'bimUngroup', ko: '그룹에서 빼기', en: 'Remove from group', tipKo: '고른 객체를 들어 있는 그룹·층에서 뺍니다.', tipEn: 'Takes the selected objects out of the groups and levels they are in.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => groupsOf(app.doc()).some((g) => g.props.Group.includes(n))),
  run: (app) => {
    const names = sel(app);
    let n = 0;
    app.transact('bim.ungroup', (doc) => { for (const g of groupsOf(doc)) { const keep = g.props.Group.filter((x) => !names.includes(x)); if (keep.length !== g.props.Group.length) { n += g.props.Group.length - keep.length; doc.setProp(g.name, 'Group', keep); } } });
    return n;
  },
});
defineCommand('bim.reorder', {
  icon: 'bimReorder', ko: '그룹 안 순서 바꾸기', en: 'Reorder children', tipKo: '고른 그룹·층에 든 객체의 순서를 번호로 다시 정합니다.', tipEn: 'Sets the order of the objects in the selected group or level by number.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => Array.isArray(objOf(app, n)?.props?.Group) && objOf(app, n).props.Group.length > 1),
  run: async (app) => {
    const g = objOf(app, sel(app).find((n) => Array.isArray(objOf(app, n)?.props?.Group) && objOf(app, n).props.Group.length > 1));
    const kids = g.props.Group;
    const v = await app.form({ ko: '그룹 안 순서 바꾸기', en: 'Reorder children', icon: 'bimReorder', fields: [
      { kind: 'note', ko: '번호가 작은 것이 위로 갑니다.', en: 'Lower numbers come first.' },
      ...kids.map((k, i) => ({ key: `n${i}`, kind: 'int', ko: objOf(app, k)?.label ?? k, en: objOf(app, k)?.label ?? k, value: i + 1, min: 1 })),
    ] });
    if (!v) return null;
    const order = kids.map((k, i) => ({ k, at: Number(v[`n${i}`]) || i + 1, i })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.k);
    app.transact('bim.reorder', (doc) => doc.setProp(g.name, 'Group', order));
    return order;
  },
});
/** Ordered polylines from loose segments (ends matched within tol): [{ points, closed }]. */
export function chainSegments(segs, tol = 1e-4) {
  const left = segs.map((s) => [...s]); const out = [];
  const near = (a, b) => vlen(vsub(a, b)) < tol;
  while (left.length) {
    const pts = [...left.shift()];
    for (let grew = true; grew;) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const [a, b] = left[i];
        if (near(a, pts.at(-1))) pts.push(b); else if (near(b, pts.at(-1))) pts.push(a);
        else if (near(b, pts[0])) pts.unshift(a); else if (near(a, pts[0])) pts.unshift(b);
        else continue;
        left.splice(i, 1); grew = true; break;
      }
    }
    const closed = pts.length > 3 && near(pts[0], pts.at(-1));
    out.push({ points: closed ? pts.slice(0, -1) : pts, closed });
  }
  return out;
}
defineCommand('bim.rewire', {
  icon: 'bimRewire', ko: '모서리로 선 다시 잇기', en: 'Rewire', tipKo: '고른 모서리(직선)를 끝끼리 순서대로 이어 와이어를 새로 만듭니다(닫히면 닫힌 와이어).', tipEn: 'Builds new wires from the selected straight edges, joined end to end in order (closed when they close).',
  enabled: (app) => hasDoc(app) && (app.selection?.() ?? []).length > 0,
  run: async (app) => {
    const chains = chainSegments(pickedSegments(app));
    if (!chains.length) { app.notify?.('info', T(app, '모서리를 고르세요.', 'Select edges.')); return null; }
    const made = app.transact('bim.rewire', (doc) => chains.map((c) => doc.addObject('draft.wire', { label: doc.uniqueLabel(T(app, '와이어', 'Wire')), props: { Points: c.points, Closed: c.closed } }).name));
    await app.recompute?.();
    app.select?.(made);
    return made;
  },
});

// ───────────────────────── re-extrude a face

defineCommand('bim.reextrude', {
  icon: 'bimReextrude', ko: '면 다시 돌출', en: 'Re-extrude', tipKo: '솔리드의 평평한 면 하나를 고르면 그 면 모양을 새 돌출(두께를 고칠 수 있음)로 만들고 원래 객체를 숨깁니다.', tipEn: 'Select a flat face of a solid: its outline becomes a new extrusion (its length can be edited) and the original is hidden.',
  enabled: (app) => hasDoc(app) && (app.selection?.() ?? []).some((s) => /^Face\d+$/.test(s.sub ?? '')),
  run: async (app) => {
    const s = (app.selection?.() ?? []).find((x) => /^Face\d+$/.test(x.sub ?? ''));
    const R = app.R();
    const face = subElement(shapeOf(app, s.obj), s.sub);
    let n;
    try { const q = face.normalAt(); n = [q.x, q.y, q.z]; } catch { n = null; }
    if (!n || face.geomType !== 'PLANE') { app.notify?.('info', T(app, '평평한 면을 고르세요.', 'Select a flat face.')); return null; }
    // The face's depth through the solid along its normal (the extrusion goes inwards by that much).
    const box = resultOf(app, s.obj)?.info?.box;
    const span = box ? Math.abs(vdot(box.size, n.map(Math.abs))) : 10;
    const v = await app.form({ ko: '면 다시 돌출', en: 'Re-extrude', icon: 'bimReextrude', fields: [{ key: 'length', kind: 'length', ko: '길이', en: 'Length', value: Math.round(span * 1000) / 1000, min: 1e-3 }] });
    if (!v) return null;
    const name = app.transact('bim.reextrude', (doc) => {
      const f = doc.addObject('arch.element', { label: doc.uniqueLabel(T(app, '면', 'Face')), props: { Brep: brepText(R, face), IfcClass: 'IfcBuildingElementProxy' } });
      doc.setView(f.name, 'Visibility', false);
      const e = doc.addObject('part.extrude', { label: doc.uniqueLabel(doc.get(s.obj).label), props: { Base: f.name, Dir: vscale(n, -1), LengthFwd: v.length, Solid: true } });
      doc.setView(s.obj, 'Visibility', false);
      return e.name;
    });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});

// ───────────────────────── nudge the selection with the keyboard

const NUDGE = { mode: 'view' };
export const nudgeState = NUDGE;
/** The world vector one nudge moves for an arrow: along the working plane axis nearest the screen direction (view mode), or the plane's own axes. */
export function nudgeVector(arrow, cam, wp, step, mode = 'view') {
  const x = wp.xDir; const n = wp.normal; const y = vcross(n, x);
  let dir;
  if (mode === 'plane') dir = { right: x, left: vscale(x, -1), up: y, down: vscale(y, -1) }[arrow];
  else {
    const up = vnorm(cam.up); const right = vnorm(vcross(up, cam.dir));
    const want = { right, left: vscale(right, -1), up, down: vscale(up, -1) }[arrow];
    const axes = [x, y, n, vscale(x, -1), vscale(y, -1), vscale(n, -1)];
    dir = axes.reduce((best, a) => (vdot(a, want) > vdot(best, want) ? a : best), axes[0]);
  }
  return vscale(dir, step);
}
const nudgeStep = (app) => Number(app.settings?.()?.bimNudge) || SNAP.gridSize || 100;
const movable = (app) => (app.isEditingSketch?.() ? [] : sel(app).filter((n) => 'Placement' in (objOf(app, n)?.props ?? {})));
for (const [id, arrow, key, ko, en] of [
  ['bim.nudgeUp', 'up', 'Ctrl+ArrowUp', '위로 조금', 'Nudge up'], ['bim.nudgeDown', 'down', 'Ctrl+ArrowDown', '아래로 조금', 'Nudge down'],
  ['bim.nudgeLeft', 'left', 'Ctrl+ArrowLeft', '왼쪽으로 조금', 'Nudge left'], ['bim.nudgeRight', 'right', 'Ctrl+ArrowRight', '오른쪽으로 조금', 'Nudge right'],
]) {
  defineCommand(id, {
    icon: `bimNudge${arrow[0].toUpperCase()}${arrow.slice(1)}`, ko, en, key,
    tipKo: '고른 객체를 한 칸(격자 간격) 옮깁니다. 방향은 화면 방향에 가장 가까운 작업 평면 축(또는 작업 평면 축 그대로).', tipEn: 'Moves the selection one step (the grid spacing), along the working plane axis nearest the screen direction (or the plane’s own axes).',
    enabled: (app) => hasDoc(app) && movable(app).length > 0,
    run: (app) => {
      const cam = app.viewport?.cameraState?.() ?? { dir: [0, 0, 1], up: [0, 1, 0] };
      const d = nudgeVector(arrow, cam, workingPlane(app.doc()), nudgeStep(app), NUDGE.mode);
      const names = movable(app);
      app.transact(id, (doc) => { for (const n of names) { const pl = normalizePlacement(doc.get(n).props.Placement); doc.setProp(n, 'Placement', { ...pl, base: vadd(pl.base, d) }); } });
      return d;
    },
  });
}
/** A placement turned by 90° (one way or the other) about an axis through its own base point. */
export function turnPlacement(pl, axis, sign) {
  const p = normalizePlacement(pl);
  const turn = { base: [0, 0, 0], ...axisAngleOf(rotationMatrix(axis, sign * 90)) };
  const out = compose(turn, p);
  return { ...out, base: p.base };
}
for (const [id, sign, key, ko, en, icon] of [
  ['bim.nudgeRotateLeft', 1, 'Ctrl+[', '왼쪽으로 90° 돌리기', 'Nudge rotate left', 'bimNudgeRotateLeft'],
  ['bim.nudgeRotateRight', -1, 'Ctrl+]', '오른쪽으로 90° 돌리기', 'Nudge rotate right', 'bimNudgeRotateRight'],
]) {
  defineCommand(id, {
    icon, ko, en, key, tipKo: '고른 객체를 자기 기준점에서 작업 평면 법선을 축으로 90° 돌립니다.', tipEn: 'Turns the selection 90° about the working plane normal through each object’s base point.',
    enabled: (app) => hasDoc(app) && movable(app).length > 0,
    run: (app) => {
      const n = workingPlane(app.doc()).normal; const names = movable(app);
      app.transact(id, (doc) => { for (const x of names) doc.setProp(x, 'Placement', turnPlacement(doc.get(x).props.Placement, n, sign)); });
      return names.length;
    },
  });
}
/** The size an extend / shrink changes: the first of Length, Height, Width that is a plain number. */
const sizeKey = (o) => ['Length', 'Height', 'Width'].find((k) => typeof o?.props?.[k] === 'number' && !(k === 'Length' && o.props.Base));
for (const [id, sign, key, ko, en, icon] of [
  ['bim.nudgeExtend', 1, 'Ctrl+Shift+ArrowUp', '조금 늘리기', 'Nudge extend', 'bimNudgeExtend'],
  ['bim.nudgeShrink', -1, 'Ctrl+Shift+ArrowDown', '조금 줄이기', 'Nudge shrink', 'bimNudgeShrink'],
]) {
  defineCommand(id, {
    icon, ko, en, key, tipKo: `고른 객체의 길이(없으면 높이·너비)를 한 칸 ${sign > 0 ? '늘립니다' : '줄입니다'}.`, tipEn: `${sign > 0 ? 'Lengthens' : 'Shortens'} the selection by one step (its length, else height or width).`,
    enabled: (app) => hasDoc(app) && !app.isEditingSketch?.() && sel(app).some((n) => sizeKey(objOf(app, n))),
    run: (app) => {
      const step = nudgeStep(app);
      app.transact(id, (doc) => { for (const n of sel(app)) { const k = sizeKey(doc.get(n)); if (k) doc.setProp(n, k, Math.max(step / 10, doc.get(n).props[k] + sign * step)); } });
      return step;
    },
  });
}
defineCommand('bim.nudgeSwitch', {
  icon: 'bimNudgeSwitch', ko: '조금 옮기기 방향 바꾸기', en: 'Nudge switch', key: 'Ctrl+/', tipKo: '화살표가 화면 방향을 따를지 작업 평면 축을 따를지 바꿉니다.', tipEn: 'Switches the arrows between following the screen and following the working plane axes.',
  checked: () => NUDGE.mode === 'plane',
  run: (app) => {
    NUDGE.mode = NUDGE.mode === 'view' ? 'plane' : 'view';
    app.notify?.('info', NUDGE.mode === 'view' ? T(app, '조금 옮기기: 화면 방향', 'Nudge: screen directions') : T(app, '조금 옮기기: 작업 평면 축', 'Nudge: working plane axes'));
    return NUDGE.mode;
  },
});

// ───────────────────────── tables: IFC elements, quantities, classification, windows

const elementsOf = (app) => { const doc = app.doc(); const s = sel(app).filter((n) => isElement(doc.get(n))); return s.length ? s : doc.list().filter((o) => isElement(o) && 'IfcClass' in o.props).map((o) => o.name); };
const classOptions = () => IFC_CLASSES.map((c) => ({ value: c, ...IFC_CLASS_LABELS[c] }));
defineCommand('bim.ifcElements', {
  icon: 'bimIfcElements', ko: 'IFC 요소 표', en: 'IFC elements', tipKo: '고른(없으면 모든) 요소의 IFC 분류와 재료를 한 표에서 고칩니다.', tipEn: 'Edits the IFC class and material of the selected (or all) elements in one table.',
  enabled: (app) => hasDoc(app) && elementsOf(app).length > 0,
  run: async (app) => {
    const doc = app.doc(); const names = elementsOf(app).filter((n) => 'IfcClass' in doc.get(n).props);
    const fields = [];
    names.forEach((n, i) => {
      const o = doc.get(n); const now = o.props.IfcClass || resultOf(app, n)?.ifc?.cls || 'IfcBuildingElementProxy';
      fields.push({ kind: 'heading', ko: o.label, en: o.label },
        { key: `c${i}`, kind: 'enum', ko: 'IFC 분류', en: 'IFC class', value: IFC_CLASSES.includes(now) ? now : 'IfcBuildingElementProxy', options: classOptions() },
        { key: `m${i}`, kind: 'text', ko: '재료', en: 'Material', value: o.props.Material ?? '' });
    });
    const v = await app.form({ ko: 'IFC 요소 표', en: 'IFC elements', icon: 'bimIfcElements', fields });
    if (!v) return null;
    app.transact('bim.ifcElements', (d) => names.forEach((n, i) => {
      const o = d.get(n); const kindCls = resultOf(app, n)?.ifc?.cls;
      const cls = v[`c${i}`];
      if (o.type === 'arch.element' || o.type === 'arch.component' || cls !== (o.props.IfcClass || kindCls)) d.setProp(n, 'IfcClass', o.type === 'arch.element' || o.type === 'arch.component' || cls !== kindCls ? cls : '');
      if ((o.props.Material ?? '') !== v[`m${i}`]) d.setProp(n, 'Material', String(v[`m${i}`] ?? ''));
    }));
    return names.length;
  },
});
const QUANTITIES = ['Length', 'Width', 'Height', 'Area', 'Volume'];
const Q_LABELS = { Length: ['길이', 'Length'], Width: ['너비', 'Width'], Height: ['높이', 'Height'], Area: ['겉넓이', 'Area'], Volume: ['부피', 'Volume'] };
defineCommand('bim.ifcQuantities', {
  icon: 'bimIfcQuantities', ko: 'IFC 수량', en: 'IFC quantities', tipKo: '고른(없으면 모든) 요소가 IFC 파일에 수량(IfcElementQuantity)으로 내보낼 값을 고릅니다.', tipEn: 'Chooses the quantities the selected (or all) elements write to IFC files (IfcElementQuantity).',
  enabled: (app) => hasDoc(app) && elementsOf(app).length > 0,
  run: async (app) => {
    const doc = app.doc(); const names = elementsOf(app).filter((n) => 'IfcQuantities' in doc.get(n).props);
    const have = new Set(names.flatMap((n) => doc.get(n).props.IfcQuantities ?? []));
    const v = await app.form({ ko: 'IFC 수량', en: 'IFC quantities', icon: 'bimIfcQuantities', fields: [
      { kind: 'note', ko: `요소 ${names.length}개`, en: `${names.length} elements` },
      ...QUANTITIES.map((k) => ({ key: k, kind: 'bool', ko: Q_LABELS[k][0], en: Q_LABELS[k][1], value: have.size ? have.has(k) : ['Length', 'Area', 'Volume'].includes(k) })),
    ] });
    if (!v) return null;
    const list = QUANTITIES.filter((k) => v[k]);
    app.transact('bim.ifcQuantities', (d) => { for (const n of names) d.setProp(n, 'IfcQuantities', list); });
    return list;
  },
});
defineCommand('bim.classification', {
  icon: 'bimClassification', ko: '분류 코드 붙이기', en: 'Classification', tipKo: '고른 요소에 분류 체계의 코드를 붙입니다(IFC 파일에 분류 참조로 나감).', tipEn: 'Gives the selected elements a code of a classification system (written to IFC files as a classification reference).',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => 'Classification' in (objOf(app, n)?.props ?? {})),
  run: async (app) => {
    const names = sel(app).filter((n) => 'Classification' in (objOf(app, n)?.props ?? {}));
    const ko = (app.lang?.() ?? 'ko') === 'ko';
    const options = [{ value: '', ko: '(직접 입력)', en: '(typed below)' }];
    for (const [sys, codes] of Object.entries(CLASSIFICATIONS)) for (const [code, k, e] of codes) options.push({ value: `${sys}: ${code} ${ko ? k : e}`, ko: `${sys} · ${code} ${k}`, en: `${sys} · ${code} ${e}` });
    const now = objOf(app, names[0]).props.Classification ?? '';
    const v = await app.form({ ko: '분류 코드 붙이기', en: 'Classification', icon: 'bimClassification', fields: [
      { key: 'pick', kind: 'enum', ko: '목록에서', en: 'From the list', value: options.some((o) => o.value === now) ? now : '', options },
      { key: 'text', kind: 'text', ko: '직접 입력 (체계: 코드 이름)', en: 'Typed (system: code name)', value: options.some((o) => o.value === now) ? '' : now },
    ] });
    if (!v) return null;
    const value = String(v.pick || v.text || '').trim();
    if (value && !parseClassification(value)) { app.notify?.('warning', T(app, '«체계: 코드 이름» 형식으로 쓰세요.', 'Write it as "system: code name".')); return null; }
    app.transact('bim.classification', (d) => { for (const n of names) d.setProp(n, 'Classification', value); });
    return value;
  },
});
defineCommand('bim.windows', {
  icon: 'bimWindows', ko: '창·문 표', en: 'Doors and windows', tipKo: '문서의 모든 창·문의 너비·높이·재료를 한 표에서 고칩니다.', tipEn: 'Edits the width, height and material of every door and window of the document in one table.',
  enabled: (app) => hasDoc(app) && app.doc().ofType('arch.window', 'arch.door').length > 0,
  run: async (app) => {
    const list = app.doc().ofType('arch.window', 'arch.door');
    const fields = [];
    list.forEach((o, i) => fields.push({ kind: 'heading', ko: o.label, en: o.label },
      { key: `w${i}`, kind: 'length', ko: '너비', en: 'Width', value: o.props.Width, min: 10 },
      { key: `h${i}`, kind: 'length', ko: '높이', en: 'Height', value: o.props.Height, min: 10 },
      { key: `m${i}`, kind: 'text', ko: '재료', en: 'Material', value: o.props.Material ?? '' }));
    const v = await app.form({ ko: '창·문 표', en: 'Doors and windows', icon: 'bimWindows', fields });
    if (!v) return null;
    app.transact('bim.windows', (d) => list.forEach((o, i) => {
      if (o.props.Width !== v[`w${i}`]) d.setProp(o.name, 'Width', v[`w${i}`]);
      if (o.props.Height !== v[`h${i}`]) d.setProp(o.name, 'Height', v[`h${i}`]);
      if ((o.props.Material ?? '') !== v[`m${i}`]) d.setProp(o.name, 'Material', String(v[`m${i}`] ?? ''));
    }));
    await app.recompute?.();
    return list.length;
  },
});

// ───────────────────────── preflight

/** The checks run before an IFC export: [{ id, ko, en, failed: [names] }]. */
export function preflight(doc) {
  // Hidden elements another element is made from (the column a structural system copies) are its inputs, not elements.
  const inputs = new Set(doc.list().flatMap((o) => (isElement(o) ? doc.dependencies(o) : [])));
  const elements = doc.list().filter((o) => isElement(o) && !['arch.axis', 'arch.grid', 'arch.sectionPlane', 'arch.schedule', 'arch.profile', 'arch.panelCut', 'arch.panelSheet', 'arch.cutPlane'].includes(o.type))
    .filter((o) => !(o.view?.Visibility === false && inputs.has(o.name)));
  const levels = doc.ofType('arch.level', 'arch.buildingPart');
  const inLevel = new Set();
  const walk = (n) => { for (const k of doc.get(n)?.props?.Group ?? []) { inLevel.add(k); walk(k); } };
  for (const l of levels) walk(l.name);
  const labels = new Map();
  for (const o of elements) labels.set(o.label, (labels.get(o.label) ?? 0) + 1);
  const r = (o) => doc.results.get(o.name);
  return [
    { id: 'site', ko: '대지·건물이 있음', en: 'A site and a building exist', failed: doc.ofType('arch.site').length && doc.ofType('arch.building').length ? [] : ['—'] },
    { id: 'levels', ko: '층이 하나 이상 있음', en: 'At least one level', failed: levels.length ? [] : ['—'] },
    { id: 'inLevel', ko: '모든 요소가 층 안에 있음', en: 'Every element is in a level', failed: elements.filter((o) => !inLevel.has(o.name)).map((o) => o.name) },
    { id: 'solid', ko: '모든 요소가 솔리드', en: 'Every element is a solid', failed: nonSolidElements(doc) },
    { id: 'errors', ko: '계산 오류 없음', en: 'No build errors', failed: elements.filter((o) => r(o)?.error).map((o) => o.name) },
    { id: 'class', ko: '일반 요소(Proxy) 아님', en: 'No generic proxies', failed: elements.filter((o) => (o.props.IfcClass || r(o)?.ifc?.cls || 'IfcBuildingElementProxy') === 'IfcBuildingElementProxy').map((o) => o.name) },
    { id: 'names', ko: '이름이 겹치지 않음', en: 'Unique names', failed: elements.filter((o) => labels.get(o.label) > 1).map((o) => o.name) },
    { id: 'material', ko: '재료가 정해짐', en: 'Materials set', failed: elements.filter((o) => 'Material' in o.props && !String(o.props.Material ?? '').trim()).map((o) => o.name) },
    { id: 'quantities', ko: 'IFC 수량이 정해짐', en: 'IFC quantities chosen', failed: elements.filter((o) => 'IfcQuantities' in o.props && !(o.props.IfcQuantities ?? []).length).map((o) => o.name) },
    { id: 'classification', ko: '분류 코드가 붙음', en: 'Classified', failed: elements.filter((o) => 'Classification' in o.props && !parseClassification(o.props.Classification)).map((o) => o.name) },
  ];
}
defineCommand('bim.preflight', {
  icon: 'bimPreflight', ko: 'IFC 내보내기 전 점검', en: 'Preflight checks', tipKo: 'IFC 로 내보내기 전에 대지·층·솔리드·분류·이름·재료·수량을 점검해 목록으로 보여 줍니다.', tipEn: 'Checks the model before an IFC export (site, levels, solids, classes, names, materials, quantities) and lists the results.',
  enabled: hasDoc,
  run: async (app) => {
    await app.recompute?.();
    const doc = app.doc(); const ko = (app.lang?.() ?? 'ko') === 'ko';
    const checks = preflight(doc);
    const fields = checks.map((c) => ({ kind: 'note', ko: `${c.failed.length ? '✖' : '✔'} ${c.ko}${c.failed.length ? ` — ${c.failed.length}` : ''}`, en: `${c.failed.length ? '✖' : '✔'} ${c.en}${c.failed.length ? ` — ${c.failed.length}` : ''}` }));
    for (const c of checks) if (c.failed.length) app.report?.(`${ko ? c.ko : c.en}: ${c.failed.map((n) => doc.get(n)?.label ?? n).join(', ')}`, 'warning');
    const failing = [...new Set(checks.flatMap((c) => c.failed).filter((n) => doc.get(n)))];
    const v = await app.form({ ko: 'IFC 내보내기 전 점검', en: 'Preflight checks', icon: 'bimPreflight', fields: [...fields, { key: 'select', kind: 'bool', ko: '걸린 요소 고르기', en: 'Select the failing elements', value: failing.length > 0 }] });
    if (v?.select) app.select?.(failing);
    return checks;
  },
});

// ───────────────────────── project set-up, set-up, plan views

defineCommand('bim.projectManager', {
  icon: 'bimProjectManager', ko: '프로젝트 만들기', en: 'Project manager', tipKo: '대화 상자 하나로 대지·건물·층 여러 개·축 체계를 한꺼번에 만듭니다.', tipEn: 'Creates a site, a building, several levels and an axis system in one dialog.',
  enabled: hasDoc,
  run: async (app) => {
    const v = await app.form({ ko: '프로젝트 만들기', en: 'Project manager', icon: 'bimProjectManager', fields: [
      { key: 'site', kind: 'text', ko: '대지 이름', en: 'Site name', value: T(app, '대지', 'Site') },
      { key: 'building', kind: 'text', ko: '건물 이름', en: 'Building name', value: T(app, '건물', 'Building') },
      { key: 'levels', kind: 'int', ko: '층 수', en: 'Levels', value: 3, min: 1, max: 200 },
      { key: 'height', kind: 'length', ko: '층 높이', en: 'Level height', value: 3000, min: 100 },
      { key: 'grid', kind: 'bool', ko: '축 체계 만들기', en: 'Make an axis system', value: true },
      { key: 'nx', kind: 'int', ko: 'X 칸 수', en: 'Bays along X', value: 3, min: 1, max: 100 },
      { key: 'sx', kind: 'length', ko: 'X 간격', en: 'X spacing', value: 6000, min: 100 },
      { key: 'ny', kind: 'int', ko: 'Y 칸 수', en: 'Bays along Y', value: 2, min: 1, max: 100 },
      { key: 'sy', kind: 'length', ko: 'Y 간격', en: 'Y spacing', value: 5000, min: 100 },
    ] });
    if (!v) return null;
    const made = app.transact('bim.projectManager', (doc) => {
      const levels = [];
      for (let i = 0; i < v.levels; i++) levels.push(doc.addObject('arch.level', { label: doc.uniqueLabel(T(app, `${i}층`, `Level ${i}`)), props: { Elevation: i * v.height, Height: v.height, Group: [] } }).name);
      const building = doc.addObject('arch.building', { label: doc.uniqueLabel(v.building || 'Building'), props: { Group: levels } }).name;
      const extra = [];
      if (v.grid) extra.push(doc.addObject('arch.grid', { label: doc.uniqueLabel(T(app, '축 체계', 'Axes')), props: { XSpacings: Array(v.nx).fill(v.sx), YSpacings: Array(v.ny).fill(v.sy) } }).name);
      const site = doc.addObject('arch.site', { label: doc.uniqueLabel(v.site || 'Site'), props: { Group: [building, ...extra] } }).name;
      return { site, building, levels, grid: extra[0] ?? null };
    });
    await app.recompute?.();
    return made;
  },
});
/** Wall, structure and level defaults of the BIM set-up applied to the types (new objects get them). */
export function applyBimDefaults(s = {}) {
  const set = (type, key, v) => { const p = typeOf(type)?.propMap.get(key); if (p && Number.isFinite(Number(v)) && Number(v) > 0) p.default = Number(v); };
  set('arch.wall', 'Width', s.wallWidth); set('arch.wall', 'Height', s.wallHeight);
  set('arch.structure', 'Width', s.columnSize); set('arch.structure', 'Depth', s.columnSize);
  set('arch.level', 'Height', s.levelHeight);
}
defineCommand('bim.setup', {
  icon: 'bimSetup', ko: 'BIM 설정', en: 'BIM setup', tipKo: '작성자·회사, 벽·기둥·층 기본 크기, 격자·조금 옮기기 간격, 3D 배경을 한 대화 상자에서 정합니다.', tipEn: 'Sets the author and company, default wall / column / level sizes, the grid and nudge steps and the 3D background in one dialog.',
  enabled: hasDoc,
  run: async (app) => {
    const s = app.settings?.()?.bim ?? {}; const doc = app.doc();
    const v = await app.form({ ko: 'BIM 설정', en: 'BIM setup', icon: 'bimSetup', fields: [
      { kind: 'heading', ko: '문서', en: 'Document' },
      { key: 'author', kind: 'text', ko: '작성자', en: 'Author', value: doc.meta?.author ?? '' },
      { key: 'company', kind: 'text', ko: '회사', en: 'Company', value: doc.meta?.company ?? '' },
      { kind: 'heading', ko: '기본 크기', en: 'Default sizes' },
      { key: 'wallWidth', kind: 'length', ko: '벽 두께', en: 'Wall width', value: s.wallWidth ?? typeOf('arch.wall').propMap.get('Width').default, min: 1 },
      { key: 'wallHeight', kind: 'length', ko: '벽 높이', en: 'Wall height', value: s.wallHeight ?? typeOf('arch.wall').propMap.get('Height').default, min: 1 },
      { key: 'columnSize', kind: 'length', ko: '기둥 단면', en: 'Column size', value: s.columnSize ?? typeOf('arch.structure').propMap.get('Width').default, min: 1 },
      { key: 'levelHeight', kind: 'length', ko: '층 높이', en: 'Level height', value: s.levelHeight ?? 3000, min: 1 },
      { kind: 'heading', ko: '작업', en: 'Working' },
      { key: 'grid', kind: 'length', ko: '격자 간격', en: 'Grid spacing', value: SNAP.gridSize, min: 1e-3 },
      { key: 'nudge', kind: 'length', ko: '조금 옮기기 간격 (0 = 격자 간격)', en: 'Nudge step (0 = grid spacing)', value: Number(app.settings?.()?.bimNudge) || 0, min: 0 },
      { key: 'plain', kind: 'bool', ko: '3D 배경 한 색', en: 'Plain 3D background', value: Boolean(app.settings?.()?.bimPlainBackground) },
    ] });
    if (!v) return null;
    const bim = { wallWidth: v.wallWidth, wallHeight: v.wallHeight, columnSize: v.columnSize, levelHeight: v.levelHeight };
    applyBimDefaults(bim);
    SNAP.gridSize = v.grid;
    app.transact('bim.setup', (d) => { d.meta = { ...(d.meta ?? {}), author: v.author, company: v.company }; });
    app.updateSettings?.({ bim, bimNudge: v.nudge, bimPlainBackground: v.plain });
    setPlainBackground(app, v.plain);
    return bim;
  },
});
applyBimDefaults(globalThis.localStorage ? (() => { try { return JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? '{}')?.bim ?? {}; } catch { return {}; } })() : {});

/** The 3D view background: a plain colour (the bottom of the theme's gradient) or the gradient. */
function setPlainBackground(app, plain) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.classList.toggle('vp-plain', Boolean(plain));
  app.viewport?.applyTheme?.();
}
defineCommand('bim.background', {
  icon: 'bimBackground', ko: '배경 한 색·그러데이션', en: 'Toggle background', tipKo: '3D 보기 배경을 한 색과 그러데이션 사이에서 바꿉니다.', tipEn: 'Switches the 3D view background between a plain colour and a gradient.',
  checked: (app) => Boolean(app.settings?.()?.bimPlainBackground),
  run: (app) => {
    const plain = !app.settings?.()?.bimPlainBackground;
    app.updateSettings?.({ bimPlainBackground: plain });
    setPlainBackground(app, plain);
    return plain;
  },
});
defineCommand('bim.wpView', {
  icon: 'bimWPView', ko: '작업 평면 정면 보기', en: 'Working plane view', tipKo: '작업 평면을 똑바로 내려다보도록 3D 보기를 돌립니다.', tipEn: 'Turns the 3D view to look straight at the working plane.',
  enabled: hasDoc,
  run: (app) => {
    const wp = workingPlane(app.doc());
    app.viewport?.setView?.(null, { frameOf: { normal: wp.normal, yDir: vcross(wp.normal, wp.xDir) } });
    return wp.normal;
  },
});
defineCommand('bim.create2DViews', {
  icon: 'bimCreate2DViews', ko: '층마다 평면도', en: 'Create 2D views', tipKo: '요소가 있는 층마다 단면 평면(바닥에서 1.1 m)과 그 평면도가 든 도면 페이지를 한 번에 만듭니다.', tipEn: 'Makes, for every level with elements, a section plane (1.1 m above its floor) and a drawing page with its plan.',
  enabled: (app) => hasDoc(app) && app.doc().ofType('arch.level').length > 0,
  run: async (app) => {
    const levels = app.doc().ofType('arch.level');
    const made = app.transact('bim.create2DViews', (doc) => levels.map((l) => {
      const members = []; const walk = (n) => { for (const k of doc.get(n)?.props?.Group ?? []) { members.push(k); walk(k); } }; walk(l.name);
      // The level's elements, named (so the plane never looks at the pages made here); a level with none gets no view.
      const objects = members.filter((k) => isElement(doc.get(k)) && !['arch.sectionPlane', 'arch.axis', 'arch.grid', 'arch.schedule'].includes(doc.get(k).type));
      if (!objects.length) return null;
      const plane = doc.addObject('arch.sectionPlane', { label: doc.uniqueLabel(`${l.label} ${T(app, '평면', 'plan')}`), props: { Placement: { base: [0, 0, Number(l.props.Elevation) + 1100], axis: [0, 0, 1], angle: 0 }, Objects: objects } });
      doc.setView(plane.name, 'Visibility', false);
      const page = newPage(doc, { paper: 'A3', title: `${l.label}` });
      addToPage(doc, page, 'td.archView', { SectionPlane: plane.name, ScaleType: 'Automatic', X: 210, Y: 160 });
      return { level: l.name, plane: plane.name, page: page.name };
    }).filter(Boolean));
    await app.recompute?.();
    if (made.length < levels.length) app.notify?.('info', T(app, `요소가 없는 층 ${levels.length - made.length}개는 건너뛰었습니다.`, `Skipped ${levels.length - made.length} levels without elements.`));
    return made;
  },
});

// ───────────────────────── comparing with IFC files; an IFC snapshot of the document

/** The products of an IFC text by GlobalId: { id, cls, name, tag, sig } (sig: placement and geometry, rounded). */
export function ifcProducts(text) {
  const r = readIfc(text);
  const round = (v) => JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x));
  const out = new Map();
  for (const p of r.products.values()) {
    if (p.cls === 'IFCOPENINGELEMENT') continue;
    const gid = String(p.args?.[0] ?? p.id);
    out.set(gid, { id: gid, cls: p.cls, name: String(p.name ?? ''), tag: String(p.tag ?? ''), attrs: round([p.args?.[3] ?? null, p.args?.[4] ?? null, ...(p.args ?? []).slice(7)]), sig: round({ f: p.frame, g: p.geometry }) });
  }
  return out;
}
/** Differences between two IFC texts: added, removed and changed products (what changed: class, name, shape). */
export function ifcDiff(before, after) {
  const a = ifcProducts(before); const b = ifcProducts(after);
  const added = []; const removed = []; const changed = [];
  for (const [id, p] of b) if (!a.has(id)) added.push(p);
  for (const [id, p] of a) if (!b.has(id)) removed.push(p);
  for (const [id, p] of b) {
    const q = a.get(id);
    if (!q) continue;
    const what = [];
    if (q.cls !== p.cls) what.push('class'); if (q.name !== p.name) what.push('name'); if (q.attrs !== p.attrs) what.push('attributes'); if (q.sig !== p.sig) what.push('shape');
    if (what.length) changed.push({ ...p, what });
  }
  return { added, removed, changed };
}
const WHAT = { class: ['분류', 'class'], name: ['이름', 'name'], attributes: ['IFC 속성', 'IFC attributes'], shape: ['모양·위치', 'shape or place'] };
/** Writes a diff to the report and selects the objects it names (by their tag = object name). */
function reportDiff(app, d, title) {
  const ko = (app.lang?.() ?? 'ko') === 'ko'; const doc = app.doc();
  const line = (p) => `${p.name || p.tag} (${p.cls.replace(/^IFC/, 'Ifc')})`;
  app.report?.(`${title}: +${d.added.length} −${d.removed.length} ~${d.changed.length}`, 'info');
  for (const p of d.added) app.report?.(`+ ${line(p)}`, 'info');
  for (const p of d.removed) app.report?.(`− ${line(p)}`, 'warning');
  for (const p of d.changed) app.report?.(`~ ${line(p)}: ${p.what.map((w) => WHAT[w][ko ? 0 : 1]).join(', ')}`, 'info');
  const byAttr = (p) => doc.list().find((o) => o.props?.IfcGlobalId === p.id || (p.tag && o.props?.IfcTag === p.tag))?.name;
  const names = [...d.added, ...d.changed].map((p) => (doc.get(p.tag) ? p.tag : byAttr(p))).filter(Boolean);
  app.select?.(names);
  const total = d.added.length + d.removed.length + d.changed.length;
  app.notify?.(total ? 'info' : 'success', total ? T(app, `달라진 요소 ${total}개(보고서 참고)`, `${total} elements differ (see the report)`) : T(app, '달라진 것이 없습니다.', 'No differences.'));
  app.showReport?.();
  return d;
}
const schemaOf = (doc) => doc.meta?.ifc?.schema ?? 'IFC4';
defineCommand('bim.diff', {
  icon: 'bimDiff', ko: 'IFC 파일과 비교', en: 'IFC diff', tipKo: '열어 고른 IFC 파일과 지금 모델을 비교해 더해진·없어진·바뀐 요소를 보고합니다.', tipEn: 'Compares the model with an IFC file you open and reports the added, removed and changed elements.',
  enabled: hasDoc,
  run: async (app) => {
    const files = await app.openFilesWith?.({ accept: ['.ifc'] });
    const f = files?.[0];
    if (!f) return null;
    await app.recompute?.();
    const text = typeof f.bytes === 'string' ? f.bytes : new TextDecoder().decode(f.bytes);
    try { parseStep(text); } catch { app.notify?.('error', T(app, 'IFC 파일을 읽을 수 없습니다.', 'Cannot read the IFC file.')); return null; }
    const now = writeIfc(app.doc(), [], { schema: schemaOf(app.doc()) }).text;
    return reportDiff(app, ifcDiff(text, now), f.name);
  },
});
/** Gives every product of the document its IFC GlobalId (the one the file has now) and keeps an IFC snapshot. */
export function convertToIfc(doc, schema = 'IFC4') {
  const text = writeIfc(doc, [], { schema }).text;
  const ids = [];
  for (const p of ifcProducts(text).values()) {
    const o = doc.get(p.tag) ?? doc.list().find((x) => x.props?.IfcTag && x.props.IfcTag === p.tag);
    if (!o || isIfcGuid(o.props?.IfcGlobalId)) continue;
    doc.setProp(o.name, 'IfcGlobalId', p.id); ids.push(o.name);
  }
  doc.meta = { ...(doc.meta ?? {}), ifc: { schema, base: writeIfc(doc, [], { schema }).text, at: new Date().toISOString() } };
  return ids;
}
defineCommand('ifc.convertDocument', {
  icon: 'ifcConvertDocument', ko: 'IFC 문서로 바꾸기', en: 'Convert document to IFC',
  tipKo: '문서를 IFC 문서로 바꿉니다: 요소마다 IFC 속성(GlobalId·ObjectType·Tag·PredefinedType·설명)을 속성 창에서 고칠 수 있고, 그대로 IFC 파일에 쓰입니다. IFC 스냅숏도 붙어 IFC 차이 보기로 바뀐 요소를 봅니다.',
  tipEn: 'Makes the document an IFC document: each element shows its IFC attributes (GlobalId, ObjectType, Tag, PredefinedType, description) in the property editor to edit, and they are written to the IFC file as they are. An IFC snapshot is attached too, so IFC diff shows what changed.',
  enabled: hasDoc,
  checked: (app) => Boolean(app.doc()?.meta?.ifc?.base),
  run: async (app) => {
    const v = await app.form({ ko: 'IFC 문서로 바꾸기', en: 'Convert document to IFC', icon: 'ifcConvertDocument', fields: [{ key: 'schema', kind: 'enum', ko: '스키마', en: 'Schema', value: schemaOf(app.doc()), options: IFC_SCHEMAS }] });
    if (!v) return null;
    await app.recompute?.();
    let ids = [];
    app.transact('ifc.convertDocument', (d) => { ids = convertToIfc(d, v.schema); });
    app.notify?.('success', T(app, `IFC 문서로 바꿨습니다: 요소 ${ids.length}개에 GlobalId 를 붙였습니다.`, `Converted to an IFC document: ${ids.length} elements got their GlobalId.`));
    return v.schema;
  },
});
defineCommand('ifc.diff', {
  icon: 'ifcDiff', ko: 'IFC 차이 보기', en: 'IFC diff since snapshot', tipKo: '문서의 IFC 스냅숏과 지금 모델의 차이를 보고하고, 원하면 스냅숏을 새로 고칩니다.', tipEn: 'Reports the differences between the document’s IFC snapshot and the model now, and can refresh the snapshot.',
  enabled: (app) => Boolean(app.doc()?.meta?.ifc?.base),
  run: async (app) => {
    await app.recompute?.();
    const doc = app.doc();
    const now = writeIfc(doc, doc.meta.ifc.names ?? [], { schema: schemaOf(doc) }).text;
    const d = reportDiff(app, ifcDiff(doc.meta.ifc.base, now), T(app, 'IFC 스냅숏', 'IFC snapshot'));
    if (d.added.length + d.removed.length + d.changed.length) {
      const v = await app.form({ ko: 'IFC 차이 보기', en: 'IFC diff since snapshot', icon: 'ifcDiff', fields: [{ key: 'update', kind: 'bool', ko: '스냅숏을 지금 모델로 새로 고치기', en: 'Refresh the snapshot to the model now', value: false }] });
      if (v?.update) app.transact('ifc.diff', (x) => { x.meta = { ...x.meta, ifc: { ...x.meta.ifc, base: now, at: new Date().toISOString() } }; });
    }
    return d;
  },
});
defineCommand('ifc.expand', {
  icon: 'ifcExpand', ko: 'IFC 요소 펼치기', en: 'Expand IFC element', tipKo: '솔리드가 여럿인 IFC 요소를 솔리드 하나씩 고칠 수 있는 요소로 나눠 그룹에 담습니다.', tipEn: 'Splits an IFC element of several solids into one editable element per solid, in a group.',
  enabled: (app) => hasDoc(app) && sel(app).some((n) => objOf(app, n)?.type === 'arch.element' && solidCount(shapeOf(app, n)) > 1),
  run: async (app) => {
    const R = app.R(); const made = [];
    for (const n of sel(app).filter((x) => objOf(app, x)?.type === 'arch.element' && solidCount(shapeOf(app, x)) > 1)) {
      const o = objOf(app, n); const solids = shapeOf(app, n).solids;
      made.push(app.transact('ifc.expand', (doc) => {
        const kids = solids.map((s, i) => doc.addObject('arch.element', { label: doc.uniqueLabel(`${o.label} ${i + 1}`), props: { Brep: brepText(R, s), IfcClass: o.props.IfcClass, Source: o.props.Source || o.label } }).name);
        const g = doc.addObject('app.group', { label: doc.uniqueLabel(o.label), props: { Group: kids } });
        for (const lg of groupsOf(doc)) if (lg.props.Group.includes(n)) doc.setProp(lg.name, 'Group', lg.props.Group.map((x) => (x === n ? g.name : x)));
        doc.removeObjects([n]);
        return g.name;
      }));
    }
    await app.recompute?.();
    return made;
  },
});
defineCommand('ifc.makeProject', {
  icon: 'ifcMakeProject', ko: '선택으로 IFC 프로젝트', en: 'Make IFC project', tipKo: '고른 객체만 담은 IFC 프로젝트 파일을 쓰고, 그 내용을 문서의 IFC 스냅숏으로 삼습니다.', tipEn: 'Writes an IFC project file of the selected objects and keeps it as the document’s IFC snapshot.',
  enabled: (app) => hasDoc(app) && sel(app).length > 0,
  run: async (app) => {
    const v = await app.form({ ko: '선택으로 IFC 프로젝트', en: 'Make IFC project', icon: 'ifcMakeProject', fields: [{ key: 'schema', kind: 'enum', ko: '스키마', en: 'Schema', value: schemaOf(app.doc()), options: IFC_SCHEMAS }] });
    if (!v) return null;
    await app.recompute?.();
    const doc = app.doc(); const names = sel(app);
    const { text, count } = writeIfc(doc, names, { schema: v.schema, author: doc.meta?.author ?? '', organization: doc.meta?.company ?? '' });
    if (!count) { app.notify?.('warning', T(app, '내보낼 건물 요소가 없습니다.', 'There are no building elements to export.')); return null; }
    app.transact('ifc.makeProject', (d) => { d.meta = { ...(d.meta ?? {}), ifc: { schema: v.schema, base: text, names, at: new Date().toISOString() } }; });
    await app.saveFile?.(`${stemOf(doc.label)}.ifc`, text, 'application/x-step', 'ifc');
    return count;
  },
});

// ───────────────────────── component library

/** The library's components: id → { ko, en, cls, parts: [[x, y, z, sx, sy, sz] boxes or ['cyl', x, y, z, r, h]] } (mm). */
export const LIBRARY = {
  table: { ko: '식탁', en: 'Dining table', cls: 'IfcFurnishingElement', parts: [[0, 0, 720, 1600, 900, 30], [40, 40, 0, 60, 60, 720], [1500, 40, 0, 60, 60, 720], [40, 800, 0, 60, 60, 720], [1500, 800, 0, 60, 60, 720]] },
  chair: { ko: '의자', en: 'Chair', cls: 'IfcFurnishingElement', parts: [[0, 0, 430, 450, 450, 40], [0, 410, 470, 450, 40, 450], [20, 20, 0, 40, 40, 430], [390, 20, 0, 40, 40, 430], [20, 390, 0, 40, 40, 430], [390, 390, 0, 40, 40, 430]] },
  desk: { ko: '책상', en: 'Desk', cls: 'IfcFurnishingElement', parts: [[0, 0, 720, 1400, 700, 30], [0, 0, 0, 450, 700, 720], [1350, 0, 0, 50, 700, 720]] },
  bed: { ko: '침대', en: 'Double bed', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 1600, 2050, 450], [0, 1990, 450, 1600, 60, 500]] },
  sofa: { ko: '소파', en: 'Sofa', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 2000, 900, 420], [0, 700, 420, 2000, 200, 400], [0, 0, 420, 200, 700, 200], [1800, 0, 420, 200, 700, 200]] },
  wardrobe: { ko: '옷장', en: 'Wardrobe', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 1200, 600, 2100]] },
  bookshelf: { ko: '책장', en: 'Bookshelf', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 20, 300, 1800], [780, 0, 0, 20, 300, 1800], ...[0, 1, 2, 3, 4].map((i) => [20, 0, i * 440, 760, 300, 20])] },
  counter: { ko: '주방 조리대', en: 'Kitchen counter', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 2400, 600, 860], [0, 0, 860, 2400, 620, 40]] },
  fridge: { ko: '냉장고', en: 'Refrigerator', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 900, 750, 1800]] },
  bathtub: { ko: '욕조', en: 'Bathtub', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 1700, 750, 550]] },
  basin: { ko: '세면대', en: 'Washbasin', cls: 'IfcFurnishingElement', parts: [[0, 0, 780, 600, 450, 70], ['cyl', 300, 225, 700, 60, 80]] },
  toilet: { ko: '변기', en: 'Toilet', cls: 'IfcFurnishingElement', parts: [['cyl', 190, 420, 0, 180, 400], [0, 0, 0, 380, 200, 780]] },
  shower: { ko: '샤워 받침', en: 'Shower tray', cls: 'IfcFurnishingElement', parts: [[0, 0, 0, 900, 900, 60]] },
  car: { ko: '자동차', en: 'Car', cls: 'IfcBuildingElementProxy', parts: [[0, 0, 300, 4500, 1800, 700], [1100, 50, 1000, 2400, 1700, 450], ...[[700, 0], [3800, 0], [700, 1800], [3800, 1800]].map(([x, y]) => ['cyl', x, y, 0, 330, 0])] },
};
/** The library component's shape (boxes and upright cylinders; a car's wheels lie across). */
export function libraryShape(R, id) {
  const item = LIBRARY[id];
  if (!item) return null;
  const parts = item.parts.map((p) => {
    if (p[0] === 'cyl') {
      const [, x, y, z, r, h] = p;
      return h > 0 ? R.makeCylinder(r, h, [x, y, z], [0, 0, 1]) : R.makeCylinder(r, 220, [x, y - 110, r], [0, 1, 0]);
    }
    const [x, y, z, sx, sy, sz] = p;
    return R.makeBox([x, y, z], [x + sx, y + sy, z + sz]);
  });
  return parts.reduce((a, b) => (a ? a.fuse(b) : b), null);
}
defineCommand('bim.library', {
  icon: 'bimLibrary', ko: '구성 요소 라이브러리', en: 'Component library', tipKo: '가구·위생 기구·자동차 같은 구성 요소를 목록에서 고르거나 파일(STEP·BREP·문서)에서 불러와 넣습니다.', tipEn: 'Inserts a component (furniture, sanitary, a car …) from the list, or from a file (STEP, BREP, document).',
  enabled: hasDoc,
  run: async (app) => {
    const ko = (app.lang?.() ?? 'ko') === 'ko';
    const v = await app.form({ ko: '구성 요소 라이브러리', en: 'Component library', icon: 'bimLibrary', fields: [
      { key: 'item', kind: 'enum', ko: '구성 요소', en: 'Component', value: 'table', options: [...Object.entries(LIBRARY).map(([k, x]) => ({ value: k, ko: x.ko, en: x.en })), { value: '@file', ko: '파일에서…', en: 'From a file…' }] },
      { key: 'at', kind: 'vector', ko: '놓을 곳', en: 'Position', value: [0, 0, 0] },
    ] });
    if (!v) return null;
    const R = app.R();
    let shape; let label; let cls = 'IfcFurnishingElement';
    if (v.item === '@file') {
      const files = await app.openFilesWith?.({ accept: ['.step', '.stp', '.brep', '.brp', '.myocad'] });
      const f = files?.[0];
      if (!f) return null;
      try { shape = await readPartFile(R, f.name, f.bytes); } catch { app.notify?.('error', T(app, '파일을 읽을 수 없습니다.', 'Cannot read the file.')); return null; }
      label = stemOf(f.name); cls = 'IfcBuildingElementProxy';
    } else { shape = libraryShape(R, v.item); label = ko ? LIBRARY[v.item].ko : LIBRARY[v.item].en; cls = LIBRARY[v.item].cls; }
    const name = app.transact('bim.library', (doc) => doc.addObject('arch.element', { label: doc.uniqueLabel(label), props: { Brep: brepText(R, shape), IfcClass: cls, Source: v.item === '@file' ? label : `library:${v.item}`, Placement: { base: v.at, axis: [0, 0, 1], angle: 0 } } }).name);
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});

// ───────────────────────── welcome and tutorial

defineCommand('bim.welcome', {
  icon: 'bimWelcome', ko: 'BIM 시작하기', en: 'BIM welcome', tipKo: 'BIM 워크벤치 소개와 첫 단계(설정·프로젝트 만들기·튜토리얼)를 보여 줍니다.', tipEn: 'Shows an introduction to the BIM workbench and first steps (setup, project, tutorial).',
  run: async (app) => {
    const v = await app.form({ ko: 'BIM 시작하기', en: 'Welcome to BIM', icon: 'bimWelcome', fields: [
      { kind: 'note', ko: 'BIM 워크벤치는 벽·기둥·슬래브·창·문 같은 건물 요소로 모델을 만들고 IFC 파일로 주고받습니다.', en: 'The BIM workbench builds models of building elements — walls, columns, slabs, windows, doors — and exchanges them as IFC files.' },
      { kind: 'note', ko: '1. BIM 설정에서 기본 크기를 정하고, 2. 프로젝트 만들기로 대지·건물·층을 만든 뒤, 3. 요소를 그려 층에 넣고, 4. 점검 후 IFC 로 내보냅니다.', en: '1. Set default sizes in BIM setup, 2. make the site, building and levels with Project manager, 3. draw elements into the levels, 4. check and export to IFC.' },
      { key: 'next', kind: 'enum', ko: '다음', en: 'Next', value: 'tutorial', options: [{ value: 'tutorial', ko: 'BIM 튜토리얼 따라 하기', en: 'Follow the BIM tutorial' }, { value: 'setup', ko: 'BIM 설정', en: 'BIM setup' }, { value: 'project', ko: '프로젝트 만들기', en: 'Project manager' }, { value: 'none', ko: '닫기', en: 'Close' }] },
    ] });
    app.updateSettings?.({ bimWelcomeSeen: true });
    const go = { tutorial: 'bim.tutorial', setup: 'bim.setup', project: 'bim.projectManager' }[v?.next];
    return go ? COMMANDS.get(go).run(app) : null;
  },
});
/** The BIM tutorial: steps that each explain and then do one thing on a new document. */
export const TUTORIAL_STEPS = [
  { ko: ['프로젝트', '대지·건물·층 두 개와 축 체계를 만듭니다.'], en: ['Project', 'Makes a site, a building, two levels and an axis system.'], run: 'project' },
  { ko: ['벽', '첫 층에 벽 네 개를 축 체계 둘레로 세웁니다.'], en: ['Walls', 'Puts four walls round the axis system on the first level.'], run: 'walls' },
  { ko: ['창과 문', '앞벽에 문 하나, 옆벽에 창 하나를 냅니다.'], en: ['Windows and doors', 'Cuts a door in the front wall and a window in a side wall.'], run: 'openings' },
  { ko: ['기둥', '축선이 만나는 곳마다 기둥을 놓습니다(구조 체계).'], en: ['Columns', 'Places a column on every axis crossing (structural system).'], run: 'columns' },
  { ko: ['슬래브', '지붕 슬래브를 덮습니다.'], en: ['Slab', 'Covers it with a roof slab.'], run: 'slab' },
  { ko: ['점검과 IFC', '분류·수량을 정하고 내보내기 전 점검을 돌립니다.'], en: ['Checks and IFC', 'Sets classes and quantities and runs the preflight checks.'], run: 'check' },
];
/** Does one tutorial step on a document (no dialogs). */
export function tutorialStep(doc, step, state) {
  if (step === 'project') {
    const levels = [0, 1].map((i) => doc.addObject('arch.level', { label: `Level ${i}`, props: { Elevation: i * 3000, Height: 3000, Group: [] } }).name);
    const building = doc.addObject('arch.building', { label: 'Building', props: { Group: levels } }).name;
    const grid = doc.addObject('arch.grid', { label: 'Axes', props: { XSpacings: [5000, 5000], YSpacings: [6000] } }).name;
    doc.addObject('arch.site', { label: 'Site', props: { Group: [building, grid] } });
    Object.assign(state, { levels, grid });
  } else if (step === 'walls') {
    const corners = [[0, 0, 0], [10000, 0, 0], [10000, 6000, 0], [0, 6000, 0]];
    state.walls = corners.map((a, i) => doc.addObject('arch.wall', { label: `Wall ${i + 1}`, props: { Points: [a, corners[(i + 1) % 4]], Width: 200, Height: 3000, Material: 'Concrete' } }).name);
    doc.setProp(state.levels[0], 'Group', [...doc.get(state.levels[0]).props.Group, ...state.walls]);
  } else if (step === 'openings') {
    const door = doc.addObject('arch.door', { label: 'Door', props: { Hosts: [state.walls[0]], Placement: { base: [5000, 0, 0], axis: [0, 0, 1], angle: 0 }, Material: 'Wood' } }).name;
    const win = doc.addObject('arch.window', { label: 'Window', props: { Hosts: [state.walls[1]], Placement: { base: [10000, 3000, 900], axis: [0, 0, 1], angle: 90 }, Material: 'Glass' } }).name;
    doc.setProp(state.levels[0], 'Group', [...doc.get(state.levels[0]).props.Group, door, win]);
  } else if (step === 'columns') {
    const col = doc.addObject('arch.structure', { label: 'Column', props: { Role: 'Column', Width: 300, Depth: 300, Length: 3000, Material: 'Concrete' } }).name;
    doc.setView(col, 'Visibility', false);
    const sys = doc.addObject('arch.structuralSystem', { label: 'Columns', props: { Structure: col, Axes: [state.grid] } }).name;
    doc.setProp(state.levels[0], 'Group', [...doc.get(state.levels[0]).props.Group, sys]);
  } else if (step === 'slab') {
    const slab = doc.addObject('arch.floor', { label: 'Roof slab', props: { Points: [[-100, -100, 3200], [10100, -100, 3200], [10100, 6100, 3200], [-100, 6100, 3200]], Thickness: 200, Material: 'Concrete' } }).name;
    doc.setProp(state.levels[1], 'Group', [...doc.get(state.levels[1]).props.Group, slab]);
  } else if (step === 'check') {
    for (const o of doc.list()) if ('IfcQuantities' in o.props && isElement(o)) doc.setProp(o.name, 'IfcQuantities', ['Length', 'Area', 'Volume']);
  }
}
defineCommand('bim.tutorial', {
  icon: 'bimTutorial', ko: 'BIM 튜토리얼', en: 'BIM tutorial', tipKo: '새 문서에서 한 단계씩 설명을 읽고 «확인» 을 누르며 작은 건물을 만들고 IFC 로 내보낼 준비까지 합니다.', tipEn: 'Builds a small building on a new document step by step — read each step and press OK — up to the IFC preflight.',
  run: async (app) => {
    await app.newDocument?.();
    app.setWorkbench?.('arch');
    const state = {};
    const ko = (app.lang?.() ?? 'ko') === 'ko';
    for (let i = 0; i < TUTORIAL_STEPS.length; i++) {
      const s = TUTORIAL_STEPS[i];
      const [title, text] = ko ? s.ko : s.en;
      const v = await app.form({ ko: `BIM 튜토리얼 ${i + 1}/${TUTORIAL_STEPS.length}: ${s.ko[0]}`, en: `BIM tutorial ${i + 1}/${TUTORIAL_STEPS.length}: ${s.en[0]}`, icon: 'bimTutorial', fields: [{ kind: 'note', ko: s.ko[1], en: s.en[1] }] });
      if (!v) return i;
      app.transact(`bim.tutorial ${title}`, (doc) => tutorialStep(doc, s.run, state));
      await app.recompute?.();
      app.fitAll?.();
      void text;
    }
    return COMMANDS.get('bim.preflight').run(app);
  },
});

// ───────────────────────── where the commands are

export const BIM_GAP_COMMANDS = ['arch.component', 'bim.convert', 'arch.cutPlane', 'arch.closeHoles', 'arch.removeShape', 'arch.selectNonSolid', 'arch.toggleBrep', 'arch.toggleSubs',
  'arch.ifcSpreadsheet', 'arch.rebarCustom', 'arch.structuralSystem', 'arch.structuresFromSelection', 'bim.trash', 'bim.emptyTrash', 'bim.glue', 'bim.unclone', 'bim.resetCloneColors',
  'bim.ungroup', 'bim.reorder', 'bim.rewire', 'bim.reextrude', 'bim.ifcElements', 'bim.ifcQuantities', 'bim.classification', 'bim.windows', 'bim.preflight', 'bim.projectManager',
  'bim.setup', 'bim.background', 'bim.wpView', 'bim.create2DViews', 'bim.diff', 'ifc.convertDocument', 'ifc.diff', 'ifc.expand', 'ifc.makeProject', 'bim.library', 'bim.welcome', 'bim.tutorial'];
export const NUDGE_COMMANDS = ['bim.nudgeUp', 'bim.nudgeDown', 'bim.nudgeLeft', 'bim.nudgeRight', 'bim.nudgeExtend', 'bim.nudgeShrink', 'bim.nudgeRotateLeft', 'bim.nudgeRotateRight', 'bim.nudgeSwitch'];
const wb = WORKBENCHES.get('arch');
if (wb && !wb.bimGapsAdded) {
  wb.bimGapsAdded = true;
  const flyouts = wb.toolbars.flatMap((t) => t.items).filter((it) => typeof it === 'object' && it.flyout);
  const grow = (icon, ids) => { const f = flyouts.find((x) => x.icon === icon); if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id); return Boolean(f); };
  grow('archCurtainWall', ['arch.component', 'arch.rebarCustom', 'arch.structuralSystem', 'arch.structuresFromSelection', 'bim.library']);
  grow('archAddComponent', ['bim.convert', 'arch.cutPlane', 'arch.closeHoles', 'arch.removeShape', 'arch.toggleSubs', 'bim.glue', 'bim.reextrude', 'bim.rewire', 'bim.unclone', 'bim.resetCloneColors', 'bim.ungroup', 'bim.reorder', 'bim.trash', 'bim.emptyTrash']);
  grow('archViewsManager', ['bim.projectManager', 'bim.setup', 'bim.create2DViews', 'bim.preflight', 'arch.selectNonSolid', 'bim.ifcElements', 'bim.ifcQuantities', 'bim.classification', 'arch.ifcSpreadsheet', 'bim.windows', 'arch.toggleBrep', 'bim.wpView', 'bim.background', 'bim.welcome', 'bim.tutorial']);
  const ifcBar = wb.toolbars.find((t) => t.id === 'arch.ifc');
  if (ifcBar) {
    const i = ifcBar.items.indexOf('arch.exportIfc');
    if (i >= 0) ifcBar.items[i] = { flyout: ['arch.exportIfc', 'bim.diff', 'ifc.convertDocument', 'ifc.diff', 'ifc.expand', 'ifc.makeProject'], icon: 'archExportIfc', ko: 'IFC 내보내기·비교', en: 'IFC export and compare' };
  }
  const menu = wb.menus[0];
  if (menu) {
    menu.items.push('-',
      { sub: { ko: '구성 요소·변환', en: 'Components and conversion', icon: 'archComponent', items: ['arch.component', 'bim.convert', 'arch.rebarCustom', 'arch.structuralSystem', 'arch.structuresFromSelection', 'bim.library'] } },
      { sub: { ko: '모양 다듬기', en: 'Shape tools', icon: 'archCutPlane', items: ['arch.cutPlane', 'arch.closeHoles', 'arch.removeShape', 'arch.toggleSubs', 'bim.glue', 'bim.reextrude', 'bim.rewire'] } },
      { sub: { ko: '정리', en: 'Organise', icon: 'bimReorder', items: ['bim.unclone', 'bim.resetCloneColors', 'bim.ungroup', 'bim.reorder', '-', 'bim.trash', 'bim.emptyTrash'] } },
      { sub: { ko: '조금 옮기기', en: 'Nudge', icon: 'bimNudgeUp', items: NUDGE_COMMANDS } },
      { sub: { ko: 'IFC 정보', en: 'IFC data', icon: 'bimIfcElements', items: ['bim.ifcElements', 'bim.ifcQuantities', 'bim.classification', 'arch.ifcSpreadsheet', 'bim.windows', 'arch.toggleBrep', 'arch.selectNonSolid', 'bim.preflight'] } },
      { sub: { ko: 'IFC 비교·스냅숏', en: 'IFC compare and snapshot', icon: 'bimDiff', items: ['bim.diff', 'ifc.convertDocument', 'ifc.diff', 'ifc.expand', 'ifc.makeProject'] } },
      { sub: { ko: '프로젝트·보기', en: 'Project and views', icon: 'bimProjectManager', items: ['bim.projectManager', 'bim.setup', 'bim.create2DViews', 'bim.wpView', 'bim.background'] } },
      'bim.welcome', 'bim.tutorial');
  }
}
// The IFC attributes of each element, shown in the property editor once the document is an IFC document.
const notIfcDoc = (obj, doc) => !doc?.meta?.ifc?.base;
const IFC_ENTITY_PROPS = [
  P('IfcGlobalId', 'string', '', L('GlobalId (22자, 비우면 자동)', 'GlobalId (22 characters; empty: automatic)', 'IFC', { hidden: notIfcDoc })),
  P('IfcObjectType', 'string', '', L('ObjectType', 'ObjectType', 'IFC', { hidden: notIfcDoc })),
  P('IfcTag', 'string', '', L('Tag (비우면 객체 이름)', 'Tag (empty: the object name)', 'IFC', { hidden: notIfcDoc })),
  P('IfcPredefinedType', 'string', '', L('PredefinedType (예: SOLIDWALL, FLOOR)', 'PredefinedType (e.g. SOLIDWALL, FLOOR)', 'IFC', { hidden: notIfcDoc })),
  P('Description', 'string', '', L('설명 (IFC Description)', 'Description (IFC)', 'IFC', { hidden: notIfcDoc })),
];
for (const [id, def] of TYPES) {
  if (!id.startsWith('arch.') || NON_ELEMENT_TYPES.has(id) || GROUP_TYPES.has?.(id) || def.kind === 'group' || def.kind === 'data') continue;
  addProps(id, ...IFC_ENTITY_PROPS);
}
void hostFrame; void shapeFromBrepText;
export const ARCH_GAPS_LOADED = true;
