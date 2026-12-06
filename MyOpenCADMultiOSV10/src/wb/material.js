// Material workbench: a library of engineering materials (steels, aluminium alloys, titanium, copper, brass,
// plastics such as ABS, PLA and nylon, glass, wood, concrete …, with physical values and a look), material
// objects that carry the values, an editor, and assigning a material to objects — it colours them and gives
// the FEM workbench and the mass report their material.
import { defineType, P } from '../core/types.js';
import { defineCommand, defineWorkbench } from './registry.js';
import {
  LIBRARY, LIBRARY_IDS, libraryOf, libraryGroups, VALUE_KEYS, valuesOf, materialObjectOf, massKg, valuesText, DEFAULT_LIBRARY_ID,
} from './material-lib.js';

export { LIBRARY, libraryOf, materialObjectOf, valuesOf, solverMaterialOf } from './material-lib.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);

// ───────────────────────── the material object

/** Property definitions of the physical values (shared with the editor form). */
export const VALUE_FIELDS = [
  { key: 'Density', kind: 'float', ko: '밀도 (kg/m³)', en: 'Density (kg/m³)', min: 0, group: ['기계적 성질', 'Mechanical'] },
  { key: 'YoungsModulus', kind: 'float', ko: '탄성 계수 (MPa)', en: "Young's modulus (MPa)", min: 0, group: ['기계적 성질', 'Mechanical'] },
  { key: 'PoissonRatio', kind: 'float', ko: '푸아송 비', en: 'Poisson ratio', min: 0, max: 0.499, group: ['기계적 성질', 'Mechanical'] },
  { key: 'YieldStrength', kind: 'float', ko: '항복 강도 (MPa)', en: 'Yield strength (MPa)', min: 0, group: ['기계적 성질', 'Mechanical'] },
  { key: 'UltimateStrength', kind: 'float', ko: '인장 강도 (MPa)', en: 'Ultimate strength (MPa)', min: 0, group: ['기계적 성질', 'Mechanical'] },
  { key: 'ThermalConductivity', kind: 'float', ko: '열전도율 (W/(m·K))', en: 'Thermal conductivity (W/(m·K))', min: 0, group: ['열적 성질', 'Thermal'] },
  { key: 'SpecificHeat', kind: 'float', ko: '비열 (J/(kg·K))', en: 'Specific heat (J/(kg·K))', min: 0, group: ['열적 성질', 'Thermal'] },
  { key: 'ThermalExpansion', kind: 'float', ko: '열팽창 계수 (1e-6/K)', en: 'Thermal expansion (1e-6/K)', min: 0, group: ['열적 성질', 'Thermal'] },
];

const steel = libraryOf(DEFAULT_LIBRARY_ID);

defineType('mat.material', {
  wb: 'material', icon: 'matMaterial', ko: '재료', en: 'Material', base: 'Material', kind: 'data', placement: false,
  tipKo: '재료의 물성값과 모양: 객체에 지정하면 색이 바뀌고 FEM 해석과 질량 계산이 이 값을 씁니다.',
  tipEn: 'A material’s physical values and look: objects it is assigned to take its colour, and FEM analyses and the mass report use its values.',
  props: [
    P('MaterialName', 'string', steel.en, L('재료 이름', 'Material name', 'Material')),
    P('LibraryId', 'string', steel.id, L('라이브러리 항목', 'Library entry', 'Material', { readOnly: true, tip: { ko: '라이브러리에서 가져온 재료의 식별자 (직접 만든 재료는 custom)', en: 'The library material it came from (custom when made by hand)' } })),
    P('Description', 'string', '', L('설명', 'Description', 'Material')),
    ...VALUE_FIELDS.map((f) => P(f.key, 'float', steel[f.key], L(f.ko, f.en, f.group[1], { min: f.min, max: f.max }))),
    P('Color', 'color', steel.Color, L('색', 'Color', 'Appearance')),
    P('Metallic', 'percent', steel.Metallic, L('금속성', 'Metallic', 'Appearance', { min: 0, max: 100 })),
    P('Roughness', 'percent', steel.Roughness, L('거칠기', 'Roughness', 'Appearance', { min: 0, max: 100 })),
    P('Transparency', 'percent', 0, L('투명도', 'Transparency', 'Appearance', { min: 0, max: 100 })),
    P('ApplyAppearance', 'bool', true, L('객체에 색 적용', 'Apply the look to the objects', 'Appearance')),
    P('Objects', 'linkList', [], L('지정한 객체', 'Assigned objects', 'Assignment')),
  ],
  // The assigned objects stay where they are in the tree.
  children: () => [],
  build: (o, ctx) => {
    const v = valuesOf(o.props);
    if (o.props.ApplyAppearance) {
      // The look follows the material: the objects' colour (not an undo step of its own: it follows the props).
      for (const n of o.props.Objects ?? []) {
        const target = ctx.doc.get(n);
        if (!target) continue;
        target.view.ShapeColor = o.props.Color;
        target.view.Transparency = o.props.Transparency;
      }
    }
    return { material: { name: o.props.MaterialName, ...v, Color: o.props.Color } };
  },
});

// ───────────────────────── document operations (also used by tests and scripts)

/** The props of a material object made from a library entry. */
export function propsFromLibrary(id) {
  const m = libraryOf(id) ?? libraryOf(DEFAULT_LIBRARY_ID);
  const out = { MaterialName: m.en, LibraryId: m.id, Color: m.Color, Metallic: m.Metallic, Roughness: m.Roughness };
  for (const k of VALUE_KEYS) out[k] = m[k];
  return out;
}

/** Makes a material object (from the library unless props say otherwise) assigned to `objects`. Returns its name. */
export function addMaterial(doc, { libraryId = DEFAULT_LIBRARY_ID, props = {}, objects = [], language = doc.language } = {}) {
  const base = libraryId ? propsFromLibrary(libraryId) : {};
  const m = libraryOf(libraryId);
  if (m && language === 'ko' && !props.MaterialName) base.MaterialName = m.ko;
  const obj = doc.addObject('mat.material', { props: { ...base, ...props }, label: props.MaterialName ?? base.MaterialName });
  if (objects.length) assignMaterial(doc, obj.name, objects);
  return obj.name;
}

/** Assigns a material object to objects (taking them off any other material). */
export function assignMaterial(doc, material, objects) {
  const list = objects.filter((n) => n !== material && doc.get(n) && doc.get(n).type !== 'mat.material');
  unassignMaterial(doc, list, { except: material });
  const m = doc.get(material);
  doc.setProp(material, 'Objects', [...new Set([...(m.props.Objects ?? []), ...list])]);
  return list;
}

/** Takes objects off their materials (the colour stays as it is). */
export function unassignMaterial(doc, objects, { except = null } = {}) {
  const gone = new Set(objects);
  for (const o of doc.list()) {
    if (o.type !== 'mat.material' || o.name === except) continue;
    const kept = (o.props.Objects ?? []).filter((n) => !gone.has(n));
    if (kept.length !== (o.props.Objects ?? []).length) doc.setProp(o.name, 'Objects', kept);
  }
}

/** Mass properties of objects with their materials: [{ name, label, volume mm³, density, mass kg, material }]. */
export function massReport(doc, names) {
  const out = [];
  for (const n of names) {
    const r = doc.results.get(n);
    if (!r?.shape) continue;
    let volume = 0;
    try { volume = doc.shapeInfo(n).Volume ?? 0; } catch { volume = 0; }
    const mo = materialObjectOf(doc, n);
    const density = mo ? Number(mo.props.Density) || 0 : null;
    let com = null;
    try { const R = doc.kernel?.(); const p = (R?.measureShapeVolumeProperties ?? R?.measureVolumeProperties)?.(r.shape); if (p?.centerOfMass) com = p.centerOfMass.map(Number); } catch { com = null; }
    out.push({ name: n, label: doc.get(n).label, volume, density, mass: density == null ? null : massKg(volume, density), material: mo?.props.MaterialName ?? null, centerOfMass: com });
  }
  return out;
}

/** The library as CSV (document units). */
export function libraryCsv() {
  const head = ['id', 'name_en', 'name_ko', 'family', ...VALUE_KEYS, 'Color'];
  const rows = LIBRARY.map((m) => [m.id, m.en, m.ko, m.family, ...VALUE_KEYS.map((k) => m[k]), m.Color]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ───────────────────────── commands

const shapesSelected = (app) => app.selectedObjects().filter((n) => app.hasShape(n) && app.doc().get(n)?.type !== 'mat.material');
const materialsSelected = (app) => app.selectedObjects().filter((n) => app.doc().get(n)?.type === 'mat.material');

/** Options for a library choice: "family · name". */
const libraryOptions = () => libraryGroups().flatMap((g) => g.items.map((m) => ({ value: m.id, ko: `${g.ko} · ${m.ko}`, en: `${g.en} · ${m.en}` })));

async function change(app, label, fn) {
  const out = await app.transact(label, () => fn(app.doc()));
  await app.recompute?.();
  return out;
}

defineCommand('mat.library', {
  icon: 'matLibrary', ko: '재료 라이브러리', en: 'Material library',
  tipKo: '라이브러리에서 재료를 골라 재료 객체를 만듭니다. 객체를 선택해 두면 그 객체에 바로 지정합니다.',
  tipEn: 'Picks a material from the library and makes a material object; selected objects get it at once.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const v = await app.form({
      ko: '재료 라이브러리', en: 'Material library', icon: 'matLibrary',
      message: { ko: `${LIBRARY.length}가지 재료 (밀도·탄성 계수·강도·열 성질·색)`, en: `${LIBRARY.length} materials (density, stiffness, strength, thermal values, colour)` },
      fields: [{ key: 'id', kind: 'enum', ko: '재료', en: 'Material', value: DEFAULT_LIBRARY_ID, options: libraryOptions() }],
    });
    if (!v) return null;
    const objects = shapesSelected(app);
    const name = await change(app, 'mat.library', (doc) => addMaterial(doc, { libraryId: v.id, objects, language: app.lang?.() }));
    const m = libraryOf(v.id);
    app.report?.(`${T(app, '재료', 'Material')}: ${isKo(app) ? m.ko : m.en} — ${valuesText(m, isKo(app))}`);
    app.select?.([name]);
    return name;
  },
});

defineCommand('mat.new', {
  icon: 'matNew', ko: '새 재료', en: 'New material',
  tipKo: '물성값을 직접 넣는 재료를 만듭니다 (선택한 객체에 지정).', tipEn: 'Makes a material with values of your own (assigned to the selected objects).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const objects = shapesSelected(app);
    const name = await change(app, 'mat.new', (doc) => addMaterial(doc, { libraryId: DEFAULT_LIBRARY_ID, props: { MaterialName: T(app, '사용자 재료', 'Custom material'), LibraryId: 'custom' }, objects }));
    app.openTask?.(name);
    return name;
  },
});

defineCommand('mat.editor', {
  icon: 'matEditor', ko: '재료 편집기', en: 'Material editor',
  tipKo: '선택한 재료의 물성값과 모양을 한 화면에서 고칩니다. 라이브러리 항목을 고르면 그 값으로 채웁니다.',
  tipEn: 'Edits the selected material’s values and look in one form; picking a library entry fills in its values.',
  enabled: (app) => app.hasDoc() && materialsSelected(app).length === 1,
  run: async (app) => {
    const name = materialsSelected(app)[0];
    const o = app.doc().get(name);
    const keep = '(keep)';
    const v = await app.form({
      ko: `재료 편집기: ${o.label}`, en: `Material editor: ${o.label}`, icon: 'matEditor',
      fields: [
        { key: 'MaterialName', kind: 'string', ko: '재료 이름', en: 'Material name', value: o.props.MaterialName },
        { key: 'library', kind: 'enum', ko: '라이브러리 값 불러오기', en: 'Load library values', value: keep, options: [{ value: keep, ko: '(지금 값 유지)', en: '(keep these values)' }, ...libraryOptions()] },
        { key: 'h1', kind: 'heading', ko: '기계적 성질', en: 'Mechanical' },
        ...VALUE_FIELDS.slice(0, 5).map((f) => ({ ...f, value: o.props[f.key] })),
        { key: 'h2', kind: 'heading', ko: '열적 성질', en: 'Thermal' },
        ...VALUE_FIELDS.slice(5).map((f) => ({ ...f, value: o.props[f.key] })),
        { key: 'h3', kind: 'heading', ko: '모양', en: 'Appearance' },
        { key: 'Color', kind: 'color', ko: '색', en: 'Color', value: o.props.Color },
        { key: 'Transparency', kind: 'percent', ko: '투명도', en: 'Transparency', value: o.props.Transparency, min: 0, max: 100 },
        { key: 'Description', kind: 'string', ko: '설명', en: 'Description', value: o.props.Description },
      ],
    });
    if (!v) return null;
    return change(app, 'mat.editor', (doc) => {
      if (v.library && v.library !== keep) {
        const p = propsFromLibrary(v.library);
        if (isKo(app)) p.MaterialName = libraryOf(v.library).ko;
        for (const [k, x] of Object.entries(p)) doc.setProp(name, k, x);
        doc.setLabel(name, p.MaterialName);
        return name;
      }
      const edited = VALUE_KEYS.some((k) => Number(v[k]) !== Number(o.props[k]));
      for (const k of [...VALUE_KEYS, 'MaterialName', 'Color', 'Transparency', 'Description']) if (v[k] != null) doc.setProp(name, k, v[k]);
      if (edited) doc.setProp(name, 'LibraryId', 'custom');
      if (v.MaterialName) doc.setLabel(name, v.MaterialName);
      return name;
    });
  },
});

defineCommand('mat.assign', {
  icon: 'matAssign', ko: '재료 지정', en: 'Assign material',
  tipKo: '선택한 객체에 재료를 지정합니다 (선택한 재료 객체, 아니면 문서의 재료나 라이브러리에서 고름).',
  tipEn: 'Assigns a material to the selected objects (the selected material object, else one of the document’s or the library’s).',
  enabled: (app) => app.hasDoc() && shapesSelected(app).length >= 1,
  run: async (app) => {
    const objects = shapesSelected(app);
    let material = materialsSelected(app)[0] ?? null;
    if (!material) {
      const existing = app.doc().ofType('mat.material').map((o) => ({ value: `doc:${o.name}`, ko: `문서 · ${o.label}`, en: `Document · ${o.label}` }));
      const v = await app.form({
        ko: '재료 지정', en: 'Assign material', icon: 'matAssign',
        message: { ko: `${objects.length}개 객체에 지정합니다.`, en: `For ${objects.length} object(s).` },
        fields: [{ key: 'pick', kind: 'enum', ko: '재료', en: 'Material', value: existing[0]?.value ?? DEFAULT_LIBRARY_ID, options: [...existing, ...libraryOptions()] }],
      });
      if (!v) return null;
      material = v.pick;
    }
    return change(app, 'mat.assign', (doc) => {
      if (String(material).startsWith('doc:')) material = material.slice(4);
      if (doc.get(material)?.type === 'mat.material') { assignMaterial(doc, material, objects); return material; }
      return addMaterial(doc, { libraryId: material, objects, language: app.lang?.() });
    });
  },
});

defineCommand('mat.unassign', {
  icon: 'matUnassign', ko: '재료 지정 해제', en: 'Remove material',
  tipKo: '선택한 객체를 재료 목록에서 뺍니다.', tipEn: 'Takes the selected objects off their materials.',
  enabled: (app) => app.hasDoc() && shapesSelected(app).some((n) => materialObjectOf(app.doc(), n)),
  run: (app) => change(app, 'mat.unassign', (doc) => unassignMaterial(doc, shapesSelected(app))),
});

defineCommand('mat.massProperties', {
  icon: 'matMass', ko: '재료로 질량 계산', en: 'Mass from material',
  tipKo: '선택한 객체(없으면 재료가 있는 모든 객체)의 부피·밀도·질량·무게 중심을 보고서에 씁니다.',
  tipEn: 'Reports volume, density, mass and centre of mass of the selected objects (else of every object with a material).',
  enabled: (app) => app.hasDoc(),
  run: (app) => {
    const doc = app.doc();
    let names = shapesSelected(app);
    if (!names.length) names = [...new Set(doc.ofType('mat.material').flatMap((o) => o.props.Objects ?? []))];
    const rows = massReport(doc, names);
    if (!rows.length) { app.notify?.('info', T(app, '질량을 잴 객체를 고르세요.', 'Select the objects to weigh.')); return rows; }
    app.report?.(T(app, '── 재료로 계산한 질량', '── Mass from material'));
    let total = 0;
    for (const r of rows) {
      const com = r.centerOfMass ? ` · ${T(app, '무게 중심', 'centre of mass')} (${r.centerOfMass.map((x) => Number(x.toFixed(3))).join(', ')})` : '';
      if (r.mass == null) app.report?.(`${r.label}: V=${fmt(r.volume)} mm³ · ${T(app, '재료 없음', 'no material')}${com}`, 'warning');
      else { total += r.mass; app.report?.(`${r.label}: ${r.material} · V=${fmt(r.volume)} mm³ · ρ=${r.density} kg/m³ · m=${fmt(r.mass)} kg${com}`); }
    }
    app.report?.(`${T(app, '합계', 'Total')}: ${fmt(total)} kg`);
    app.notify?.('info', `${T(app, '질량 합계', 'Total mass')}: ${fmt(total)} kg`);
    return rows;
  },
});

defineCommand('mat.report', {
  icon: 'matReport', ko: '재료 목록', en: 'Material list',
  tipKo: '문서의 재료와 지정된 객체를 보고서에 씁니다.', tipEn: 'Lists the document’s materials and their objects in the report.',
  enabled: (app) => app.hasDoc(),
  run: (app) => {
    const doc = app.doc();
    const list = doc.ofType('mat.material');
    app.report?.(T(app, `── 재료 ${list.length}개`, `── ${list.length} material(s)`));
    for (const o of list) {
      const objs = (o.props.Objects ?? []).map((n) => doc.get(n)?.label ?? n).join(', ') || '—';
      app.report?.(`${o.label} [${o.props.LibraryId}] — ${valuesText(valuesOf(o.props), isKo(app))} — ${T(app, '객체', 'objects')}: ${objs}`);
    }
    return list.map((o) => o.name);
  },
});

defineCommand('mat.exportLibrary', {
  icon: 'matExportCsv', ko: '라이브러리 CSV로 내보내기', en: 'Export library as CSV',
  tipKo: '재료 라이브러리 전체를 CSV 파일로 저장합니다.', tipEn: 'Saves the whole material library as a CSV file.',
  enabled: () => true,
  run: (app) => app.saveFile?.('materials.csv', libraryCsv(), 'text/csv', 'csv'),
});

const fmt = (x) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(4) : String(Number(x.toFixed(4))));

// ───────────────────────── workbench

defineWorkbench('material', {
  icon: 'matWorkbench', ko: '재료', en: 'Material', order: 85,
  tipKo: '재료 워크벤치: 재료 라이브러리, 편집기, 객체에 재료 지정, 재료로 질량 계산',
  tipEn: 'Material workbench: material library, editor, assigning materials to objects and mass from material',
  toolbars: [
    { id: 'mat.materials', ko: '재료', en: 'Materials', items: ['mat.library', 'mat.new', 'mat.editor'] },
    { id: 'mat.assignment', ko: '지정', en: 'Assignment', items: ['mat.assign', 'mat.unassign'] },
    { id: 'mat.tools', ko: '도구', en: 'Tools', items: ['mat.massProperties', 'mat.report', 'mat.exportLibrary'] },
  ],
  menus: [
    {
      id: 'material', ko: '재료', en: 'Material', items: [
        'mat.library', 'mat.new', 'mat.editor', '-', 'mat.assign', 'mat.unassign', '-', 'mat.massProperties', 'mat.report', 'mat.exportLibrary',
      ],
    },
  ],
});

export const MATERIAL_LOADED = true;
export { LIBRARY_IDS };
