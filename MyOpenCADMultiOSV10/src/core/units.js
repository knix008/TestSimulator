// Quantities: lengths are stored in millimetres, angles in degrees (what the property editor, the expressions
// and the files use). Text like "2.5 cm", "1in", "45°", "0.5 rad" is read into those base units; values are
// shown in the unit system chosen in the settings.

/** Length units → millimetres. */
export const LENGTH_UNITS = {
  nm: 1e-6, um: 1e-3, 'µm': 1e-3, mm: 1, cm: 10, dm: 100, m: 1000, km: 1e6,
  in: 25.4, '"': 25.4, ft: 304.8, "'": 304.8, yd: 914.4, mi: 1609344, thou: 0.0254, mil: 0.0254,
};
/** Angle units → degrees. */
export const ANGLE_UNITS = { deg: 1, '°': 1, rad: 180 / Math.PI, gon: 0.9, grad: 0.9, "′": 1 / 60, '″': 1 / 3600 };
/** Other units the expressions understand (their value in the base unit of their kind). */
export const OTHER_UNITS = {
  kg: { kind: 'mass', k: 1 }, g: { kind: 'mass', k: 1e-3 }, t: { kind: 'mass', k: 1000 }, lb: { kind: 'mass', k: 0.45359237 },
  s: { kind: 'time', k: 1 }, min: { kind: 'time', k: 60 }, h: { kind: 'time', k: 3600 },
  N: { kind: 'force', k: 1 }, kN: { kind: 'force', k: 1000 }, MPa: { kind: 'pressure', k: 1 }, GPa: { kind: 'pressure', k: 1000 }, Pa: { kind: 'pressure', k: 1e-6 }, kPa: { kind: 'pressure', k: 1e-3 },
  K: { kind: 'temperature', k: 1 }, W: { kind: 'power', k: 1 }, kW: { kind: 'power', k: 1000 },
  l: { kind: 'volume', k: 1e6 }, ml: { kind: 'volume', k: 1e3 },
};

/** Unit systems for showing lengths. */
export const UNIT_SYSTEMS = {
  mm: { unit: 'mm', factor: 1 },
  cm: { unit: 'cm', factor: 10 },
  m: { unit: 'm', factor: 1000 },
  in: { unit: 'in', factor: 25.4 },
  ft: { unit: 'ft', factor: 304.8 },
};

export const unitOf = (name) => {
  if (Object.hasOwn(LENGTH_UNITS, name)) return { kind: 'length', k: LENGTH_UNITS[name] };
  if (Object.hasOwn(ANGLE_UNITS, name)) return { kind: 'angle', k: ANGLE_UNITS[name] };
  if (Object.hasOwn(OTHER_UNITS, name)) return OTHER_UNITS[name];
  return null;
};

/**
 * A quantity from text in the base unit of `kind` ('length' → mm, 'angle' → deg, anything else → plain number).
 * Several parts add up ("1 ft 3 in", "10 cm 5 mm"). A bare number is already in the base unit. NaN when unreadable.
 */
export function parseQuantity(text, kind = 'length') {
  if (typeof text === 'number') return text;
  const s = String(text ?? '').trim().replace(/,/g, '.');
  if (!s) return NaN;
  const re = /([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-zA-Zµ°′″"']*)/gy;
  let total = 0; let any = false; let m;
  let rest = s;
  re.lastIndex = 0;
  while (rest.length) {
    re.lastIndex = 0;
    m = re.exec(rest);
    if (!m || !m[0]) return NaN;
    const value = Number(m[1]);
    const name = m[2];
    if (!name) total += value;
    else {
      const u = unitOf(name);
      if (!u) return NaN;
      if (kind === 'length' && u.kind !== 'length') return NaN;
      if (kind === 'angle' && u.kind !== 'angle') return NaN;
      total += value * u.k;
    }
    any = true;
    rest = rest.slice(m[0].length).trimStart();
  }
  return any ? total : NaN;
}

/** Rounds away float noise (1.0000000002 → 1) to `decimals` places. */
export function roundTo(value, decimals = 6) {
  const k = 10 ** decimals;
  const r = Math.round(value * k) / k;
  return Object.is(r, -0) ? 0 : r;
}

/** A number as text with at most `decimals` places and no trailing zeros. */
export function formatNumber(value, decimals = 2) {
  if (!Number.isFinite(value)) return String(value);
  const fixed = roundTo(value, decimals).toFixed(decimals);
  return decimals > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
}

/** A length (mm) in the unit system: "12.5 mm", "1.25 cm". */
export function formatLength(mm, { system = 'mm', decimals = 2, unit = true } = {}) {
  const s = UNIT_SYSTEMS[system] ?? UNIT_SYSTEMS.mm;
  const text = formatNumber(mm / s.factor, decimals);
  return unit ? `${text} ${s.unit}` : text;
}

/** An angle (degrees): "45 °". */
export function formatAngle(deg, { decimals = 2, unit = true } = {}) {
  const text = formatNumber(deg, decimals);
  return unit ? `${text} °` : text;
}

/** A value of a property kind as text. */
export function formatQuantity(value, kind, options = {}) {
  if (kind === 'length' || kind === 'distance') return formatLength(value, options);
  if (kind === 'angle') return formatAngle(value, options);
  if (kind === 'percent') return `${formatNumber(value, options.decimals ?? 2)} %`;
  return formatNumber(value, options.decimals ?? 6);
}
