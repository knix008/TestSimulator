// The rest of the material workbench: fluid and electromagnetic models on a material, an editor of one model at a
// time, appearance presets (a look without physical values), an inspector of an object's material and material
// cards (an INI text: [General], [Mechanical], [Thermal], [Fluid], [Electromagnetic], [Appearance]) read and
// written. Loaded after material.js (through parity-more.js).
import { P } from '../core/types.js';
import { defineCommand } from './registry.js';
import { addProps, extendWorkbench } from './parity-util.js';
import { VALUE_FIELDS, materialObjectOf, addMaterial } from './material.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];

/** The extra models: key, kind, Korean / English names, group. */
export const MODEL_FIELDS = [
  { key: 'KinematicViscosity', ko: '동점성 계수 (mm²/s)', en: 'Kinematic viscosity (mm²/s)', group: 'Fluid' },
  { key: 'DynamicViscosity', ko: '점성 계수 (Pa·s)', en: 'Dynamic viscosity (Pa·s)', group: 'Fluid' },
  { key: 'RelativePermittivity', ko: '비유전율', en: 'Relative permittivity', group: 'Electromagnetic' },
  { key: 'RelativePermeability', ko: '비투자율', en: 'Relative permeability', group: 'Electromagnetic' },
  { key: 'ElectricalConductivity', ko: '전기 전도도 (S/m)', en: 'Electrical conductivity (S/m)', group: 'Electromagnetic' },
];
addProps('mat.material', ...MODEL_FIELDS.map((f) => P(f.key, 'float', 0, L(f.ko, f.en, f.group, { min: 0 }))));

export const MODELS = { Mechanical: VALUE_FIELDS.filter((f) => f.group[1] === 'Mechanical').map((f) => f.key), Thermal: VALUE_FIELDS.filter((f) => f.group[1] === 'Thermal').map((f) => f.key), Fluid: ['KinematicViscosity', 'DynamicViscosity'], Electromagnetic: ['RelativePermittivity', 'RelativePermeability', 'ElectricalConductivity'] };
const MODEL_NAMES = { Mechanical: { ko: '기계적 성질', en: 'Mechanical' }, Thermal: { ko: '열적 성질', en: 'Thermal' }, Fluid: { ko: '유체', en: 'Fluid' }, Electromagnetic: { ko: '전자기', en: 'Electromagnetic' } };
const fieldOf = (key) => VALUE_FIELDS.find((f) => f.key === key) ?? MODEL_FIELDS.find((f) => f.key === key);

// ───────────────────────── appearance presets

/** Looks: Color, Metallic %, Roughness %, Transparency %. */
export const APPEARANCES = {
  Steel: ['#9aa0a8', 80, 35, 0], Chrome: ['#d8dde2', 100, 5, 0], Gold: ['#d4a838', 100, 20, 0], Copper: ['#c06a3a', 100, 30, 0], Aluminium: ['#c4c8cc', 90, 40, 0],
  Glass: ['#cfe6f0', 0, 5, 70], Rubber: ['#2a2a2a', 0, 90, 0], RedPlastic: ['#c8322e', 0, 45, 0], WhitePlastic: ['#f0f0ec', 0, 50, 0], Wood: ['#a0703c', 0, 75, 0], Concrete: ['#a8a49c', 0, 95, 0],
};
const APPEARANCE_NAMES = {
  Steel: { ko: '강철', en: 'Steel' }, Chrome: { ko: '크롬', en: 'Chrome' }, Gold: { ko: '금', en: 'Gold' }, Copper: { ko: '구리', en: 'Copper' }, Aluminium: { ko: '알루미늄', en: 'Aluminium' },
  Glass: { ko: '유리', en: 'Glass' }, Rubber: { ko: '고무', en: 'Rubber' }, RedPlastic: { ko: '빨간 플라스틱', en: 'Red plastic' }, WhitePlastic: { ko: '흰 플라스틱', en: 'White plastic' }, Wood: { ko: '나무', en: 'Wood' }, Concrete: { ko: '콘크리트', en: 'Concrete' },
};

/** Applies a look to objects (their view) and to selected material objects (their appearance values). */
export function applyAppearance(doc, names, look) {
  const [color, metallic, roughness, transparency] = APPEARANCES[look] ?? APPEARANCES.Steel;
  for (const n of names) {
    const o = doc.get(n); if (!o) continue;
    if (o.type === 'mat.material') { doc.setProp(n, 'Color', color); doc.setProp(n, 'Metallic', metallic); doc.setProp(n, 'Roughness', roughness); doc.setProp(n, 'Transparency', transparency); continue; }
    o.view.ShapeColor = color; o.view.Transparency = transparency;
  }
}

// ───────────────────────── material cards

/** A material object's card text (INI sections; values in the document's units). */
export function materialCard(props) {
  const lines = ['; material card (lengths mm, stresses MPa, density kg/m³)', '[General]', `Name=${props.MaterialName ?? ''}`, `Description=${props.Description ?? ''}`, `LibraryId=${props.LibraryId ?? ''}`];
  for (const [model, keys] of Object.entries(MODELS)) { lines.push(`[${model}]`); for (const k of keys) lines.push(`${k}=${Number(props[k]) || 0}`); }
  lines.push('[Appearance]', `Color=${props.Color ?? ''}`, `Metallic=${props.Metallic ?? 0}`, `Roughness=${props.Roughness ?? 50}`, `Transparency=${props.Transparency ?? 0}`);
  return `${lines.join('\n')}\n`;
}

/** The props of a card text: { MaterialName, Description, values …, Color … }. */
export function parseMaterialCard(text) {
  const out = {}; let section = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/^\s*[;#].*$/, '').trim(); // whole-line comments only: a colour is '#rrggbb'
    if (!line) continue;
    const s = /^\[(.+)\]$/.exec(line); if (s) { section = s[1]; continue; }
    const eq = line.indexOf('='); if (eq <= 0) continue;
    const k = line.slice(0, eq).trim(); const v = line.slice(eq + 1).trim();
    if (section === 'General') { if (k === 'Name') out.MaterialName = v; else if (k === 'Description') out.Description = v; continue; }
    if (k === 'Color') { out.Color = v; continue; }
    const n = Number(v);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

// ───────────────────────── commands

const materialSel = (app) => sel(app).find((n) => app.doc()?.get(n)?.type === 'mat.material') ?? null;
defineCommand('mat.models', {
  icon: 'matModels', ko: '재료 모델 편집', en: 'Material models', tipKo: '선택한 재료의 한 모델(기계·열·유체·전자기)의 값만 골라 편집합니다.', tipEn: 'Edits the values of one model (mechanical, thermal, fluid, electromagnetic) of the selected material.',
  enabled: (app) => app.hasDoc() && Boolean(materialSel(app)),
  run: async (app) => {
    const name = materialSel(app); const o = app.doc().get(name);
    const pick = await app.form({ ko: '재료 모델', en: 'Material model', icon: 'matModels', fields: [{ key: 'model', ko: '모델', en: 'Model', kind: 'enum', value: 'Fluid', options: Object.keys(MODELS), optionLabels: MODEL_NAMES }] });
    if (!pick) return null;
    const keys = MODELS[pick.model];
    const v = await app.form({ ko: `재료 모델: ${MODEL_NAMES[pick.model].ko}`, en: `Material model: ${MODEL_NAMES[pick.model].en}`, icon: 'matModels', fields: keys.map((k) => ({ key: k, ko: fieldOf(k).ko, en: fieldOf(k).en, kind: 'float', value: Number(o.props[k]) || 0 })) });
    if (!v) return null;
    app.transact('mat.models', () => { for (const k of keys) app.doc().setProp(name, k, Number(v[k]) || 0); });
    await app.recompute?.();
    return keys;
  },
});
defineCommand('mat.appearance', {
  icon: 'matAppearance', ko: '모양(외관) 지정', en: 'Set appearance', tipKo: '물성값 없이 외관만(금·크롬·유리·고무·나무 …) 선택한 객체나 재료에 입힙니다.', tipEn: 'Gives the selected objects or materials a look only (gold, chrome, glass, rubber, wood …), without physical values.',
  enabled: (app) => app.hasDoc() && sel(app).length > 0,
  run: async (app) => {
    const v = await app.form({ ko: '외관', en: 'Appearance', icon: 'matAppearance', fields: [{ key: 'look', ko: '외관', en: 'Look', kind: 'enum', value: 'Chrome', options: Object.keys(APPEARANCES), optionLabels: APPEARANCE_NAMES }] });
    if (!v) return null;
    const names = sel(app);
    app.transact('mat.appearance', () => applyAppearance(app.doc(), names, v.look));
    await app.recompute?.();
    app.syncScene?.();
    return v.look;
  },
});
defineCommand('mat.inspect', {
  icon: 'matInspect', ko: '재료 살펴보기', en: 'Inspect material', tipKo: '선택한 객체가 어떤 재료를 쓰는지와 그 물성값·모델 값을 보여 줍니다.', tipEn: 'Shows which material the selected object uses, with its values and models.',
  enabled: (app) => app.hasDoc() && sel(app).length === 1,
  run: async (app) => {
    const doc = app.doc(); const n = sel(app)[0];
    const m = doc.get(n)?.type === 'mat.material' ? doc.get(n) : materialObjectOf(doc, n);
    if (!m) { app.notify?.('info', T(app, '이 객체에는 재료가 없습니다.', 'This object has no material.')); return null; }
    const rows = Object.entries(MODELS).flatMap(([model, keys]) => [{ kind: 'note', ko: `— ${MODEL_NAMES[model].ko}`, en: `— ${MODEL_NAMES[model].en}` }, ...keys.map((k) => ({ kind: 'note', ko: `${fieldOf(k).ko}: ${m.props[k] ?? 0}`, en: `${fieldOf(k).en}: ${m.props[k] ?? 0}` }))]);
    await app.form({ ko: `재료: ${m.props.MaterialName}`, en: `Material: ${m.props.MaterialName}`, icon: 'matInspect', fields: rows.map((r, i) => ({ key: `r${i}`, ...r })) });
    return m.name;
  },
});
defineCommand('mat.exportCard', {
  icon: 'matExportCard', ko: '재료 카드 저장', en: 'Save material card', tipKo: '선택한 재료의 모든 값(일반·기계·열·유체·전자기·외관)을 INI 형식 재료 카드 파일로 저장합니다.', tipEn: 'Saves every value of the selected material (general, mechanical, thermal, fluid, electromagnetic, look) as an INI material card.',
  enabled: (app) => app.hasDoc() && Boolean(materialSel(app)),
  run: (app) => { const o = app.doc().get(materialSel(app)); return app.saveFile(`${o.props.MaterialName || o.label}.ini`, materialCard(o.props), 'text/plain', 'ini'); },
});
defineCommand('mat.importCard', {
  icon: 'matImportCard', ko: '재료 카드 열기', en: 'Open material card', tipKo: 'INI 형식 재료 카드를 읽어 새 재료를 만들고 선택한 객체에 지정합니다.', tipEn: 'Reads an INI material card into a new material, assigned to the selected objects.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.ini,.txt', multiple: false });
    if (!files?.length) return null;
    const f = files[0];
    const text = typeof f.text === 'function' ? await f.text() : new TextDecoder().decode(f.bytes);
    const props = parseMaterialCard(text);
    const objs = sel(app).filter((n) => app.doc().get(n)?.type !== 'mat.material');
    let name;
    app.transact('mat.importCard', () => { name = addMaterial(app.doc(), { libraryId: null, props: { LibraryId: 'custom', ...props }, objects: objs }); });
    await app.recompute?.();
    return name;
  },
});

extendWorkbench('material', {
  toolbars: [{ id: 'mat.more', ko: '재료 더 보기', en: 'More material tools', items: [{ flyout: ['mat.models', 'mat.appearance', 'mat.inspect'], icon: 'matModels', ko: '모델·외관', en: 'Models and look' }, { flyout: ['mat.importCard', 'mat.exportCard'], icon: 'matImportCard', ko: '재료 카드', en: 'Material cards' }] }],
  menu: ['mat.models', 'mat.appearance', 'mat.inspect', 'mat.importCard', 'mat.exportCard'],
});
