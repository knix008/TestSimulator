// The material library and the material an object has: the engineering materials of cad/materials.js (physical
// values and a look) in the units the document uses, and the lookup the FEM workbench and the mass report share.
//
// Units here: density kg/m³ · YoungsModulus MPa · PoissonRatio · Yield / Ultimate strength MPa ·
// ThermalConductivity W/(m·K) · SpecificHeat J/(kg·K) · ThermalExpansion 1e-6/K.
import { MATERIALS, MATERIAL_FAMILIES, familyOf } from '../cad/materials.js';

/** Family names (Korean / English) for the library lists. */
export const FAMILY_NAMES = {
  steel: ['강철', 'Steel'], tool: ['공구강', 'Tool steel'], stainless: ['스테인리스강', 'Stainless steel'], iron: ['주철', 'Cast iron'],
  aluminium: ['알루미늄 합금', 'Aluminium alloys'], copper: ['구리·황동·청동', 'Copper, brass and bronze'], titanium: ['티타늄', 'Titanium'],
  nickel: ['니켈 합금', 'Nickel alloys'], magnesium: ['마그네슘', 'Magnesium'], zinc: ['아연', 'Zinc'], refractory: ['내열 금속', 'Refractory metals'],
  precious: ['귀금속', 'Precious metals'], plastic: ['플라스틱', 'Plastics'], elastomer: ['탄성체', 'Elastomers'], composite: ['복합재', 'Composites'],
  wood: ['목재', 'Wood'], glass: ['유리', 'Glass'], ceramic: ['세라믹', 'Ceramics'], stone: ['석재·콘크리트', 'Stone and concrete'], other: ['기타', 'Other'],
};

/** A library entry in document units: { id, ko, en, family, Density, YoungsModulus, …, Color, Metallic, Roughness }. */
export function libraryEntry(m) {
  return {
    id: m.id, ko: m.ko, en: m.en, family: familyOf(m),
    Density: m.density, YoungsModulus: Math.round(m.E * 1000 * 1000) / 1000, PoissonRatio: m.nu, YieldStrength: m.yield, UltimateStrength: m.ultimate ?? m.yield,
    ThermalConductivity: m.k, SpecificHeat: m.cp, ThermalExpansion: m.alpha,
    Color: m.color ?? '#ccccd4', Metallic: Math.round((m.metal ?? 0) * 100), Roughness: Math.round((m.rough ?? 0.5) * 100),
  };
}

export const LIBRARY = MATERIALS.map(libraryEntry);
export const LIBRARY_IDS = LIBRARY.map((m) => m.id);
export const libraryOf = (id) => LIBRARY.find((m) => m.id === id) ?? null;
export const DEFAULT_LIBRARY_ID = 'steel-1020';

/** The library grouped by family, in the families' order: [{ family, ko, en, items }]. */
export function libraryGroups() {
  const groups = [];
  for (const family of MATERIAL_FAMILIES) {
    const items = LIBRARY.filter((m) => m.family === family);
    if (items.length) groups.push({ family, ko: FAMILY_NAMES[family]?.[0] ?? family, en: FAMILY_NAMES[family]?.[1] ?? family, items });
  }
  const known = new Set(MATERIAL_FAMILIES);
  const rest = LIBRARY.filter((m) => !known.has(m.family));
  if (rest.length) groups.push({ family: 'other', ko: '기타', en: 'Other', items: rest });
  return groups;
}

/** Keys of the physical values a material object carries (the property names of mat.material). */
export const VALUE_KEYS = ['Density', 'YoungsModulus', 'PoissonRatio', 'YieldStrength', 'UltimateStrength', 'ThermalConductivity', 'SpecificHeat', 'ThermalExpansion'];

/** The physical values of a material object's props (or a library entry) in document units. */
export function valuesOf(props) {
  const out = {};
  for (const k of VALUE_KEYS) out[k] = Number(props?.[k]) || 0;
  return out;
}

/** Document units → the FEM solver's material ({ E MPa, nu, density kg/m³, yield MPa, k, cp, alpha }). */
export function solverMaterialOf(values) {
  return {
    E: values.YoungsModulus > 0 ? values.YoungsModulus : 210000, nu: Math.min(0.49, Math.max(0, values.PoissonRatio ?? 0.3)),
    density: values.Density > 0 ? values.Density : 7850, yield: values.YieldStrength > 0 ? values.YieldStrength : 0,
    k: values.ThermalConductivity > 0 ? values.ThermalConductivity : 50, cp: values.SpecificHeat > 0 ? values.SpecificHeat : 500,
    alpha: values.ThermalExpansion ?? 12,
  };
}

/** The material objects (mat.material) of a document that list `name` among their objects; the last one wins. */
export function materialObjectOf(doc, name) {
  let found = null;
  for (const o of doc.list()) if (o.type === 'mat.material' && (o.props.Objects ?? []).includes(name)) found = o;
  if (found) return found;
  // A feature inside a body takes the body's material.
  const parent = doc.parentOf?.(name);
  if (parent && parent.type !== 'mat.material' && parent.name !== name) {
    for (const o of doc.list()) if (o.type === 'mat.material' && (o.props.Objects ?? []).includes(parent.name)) found = o;
  }
  return found;
}

/** Mass in kg of `volume` mm³ at `density` kg/m³. */
export const massKg = (volumeMm3, density) => volumeMm3 * 1e-9 * density;

/** Short text of a material's values for reports. */
export function valuesText(v, ko) {
  return ko
    ? `밀도 ${v.Density} kg/m³ · 탄성 계수 ${v.YoungsModulus} MPa · 푸아송 비 ${v.PoissonRatio} · 항복 강도 ${v.YieldStrength} MPa · 열전도율 ${v.ThermalConductivity} W/(m·K)`
    : `density ${v.Density} kg/m³ · Young's modulus ${v.YoungsModulus} MPa · Poisson ratio ${v.PoissonRatio} · yield ${v.YieldStrength} MPa · conductivity ${v.ThermalConductivity} W/(m·K)`;
}
