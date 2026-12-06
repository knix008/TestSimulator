// FEM results as pictures and tables: the stored result data (fem-solve.js) → a mesh coloured by a field (von
// Mises stress, displacement, principal stresses, safety factor, temperature, a mode shape), optionally deformed,
// with a colour legend and min / max markers; the summary text for the report; CSV of the nodal values.

export const RESULT_TYPES = ['von Mises stress', 'Displacement', 'Displacement X', 'Displacement Y', 'Displacement Z', 'Max principal stress', 'Min principal stress', 'Safety factor', 'Temperature', 'Mode shape'];

export const RESULT_NAMES = {
  'von Mises stress': ['폰 미제스 응력', 'von Mises stress', 'MPa'],
  Displacement: ['변위 크기', 'Displacement magnitude', 'mm'],
  'Displacement X': ['X 변위', 'Displacement X', 'mm'],
  'Displacement Y': ['Y 변위', 'Displacement Y', 'mm'],
  'Displacement Z': ['Z 변위', 'Displacement Z', 'mm'],
  'Max principal stress': ['최대 주응력', 'Max principal stress', 'MPa'],
  'Min principal stress': ['최소 주응력', 'Min principal stress', 'MPa'],
  'Safety factor': ['안전 계수', 'Safety factor', ''],
  Temperature: ['온도', 'Temperature', '°C'],
  'Mode shape': ['모드 형상', 'Mode shape', ''],
};

/** The result types a result data set can show. */
export function availableTypes(data) {
  if (!data) return [];
  if (data.kind === 'thermal') return ['Temperature'];
  if (data.kind === 'modal') return ['Mode shape'];
  return RESULT_TYPES.slice(0, 8);
}

/** The node count of a data set. */
export const nodeCount = (data) => Math.floor((data?.nodes?.length ?? 0) / 3);

/** A scalar field over the nodes: { values, type, unit, ko, en } (the type falls back to one the data has). */
export function fieldOf(data, type, mode = 1) {
  const types = availableTypes(data);
  const t = types.includes(type) ? type : types[0];
  const n = nodeCount(data);
  const values = new Float64Array(n);
  const vec = (arr, c) => { for (let i = 0; i < n; i++) values[i] = c < 0 ? Math.hypot(arr[3 * i], arr[3 * i + 1], arr[3 * i + 2]) : arr[3 * i + c]; };
  switch (t) {
    case 'von Mises stress': values.set(data.vm); break;
    case 'Displacement': vec(data.disp, -1); break;
    case 'Displacement X': vec(data.disp, 0); break;
    case 'Displacement Y': vec(data.disp, 1); break;
    case 'Displacement Z': vec(data.disp, 2); break;
    case 'Max principal stress': values.set(data.p1); break;
    case 'Min principal stress': values.set(data.p3); break;
    case 'Safety factor': for (let i = 0; i < n; i++) values[i] = Math.min(data.fos[i], 100); break;
    case 'Temperature': values.set(data.T); break;
    case 'Mode shape': vec(modeOf(data, mode).shape, -1); break;
    default: break;
  }
  const [ko, en, unit] = RESULT_NAMES[t] ?? [t, t, ''];
  return { values, type: t, unit, ko, en };
}

export const modeOf = (data, mode) => data.modes[Math.max(0, Math.min(data.modes.length - 1, (Number(mode) || 1) - 1))];

/** Displacement used to draw the deformed shape (3 per node) or null. */
export function deformationOf(data, mode = 1) {
  if (data?.kind === 'static') return data.disp;
  if (data?.kind === 'modal') return modeOf(data, mode).shape;
  return null;
}

/** Rainbow colour of t in [0, 1]: blue → cyan → green → yellow → red. */
export function colorOf(t) {
  const x = Math.max(0, Math.min(1, Number(t) || 0)) * 4;
  const i = Math.min(3, Math.floor(x)); const f = x - i;
  const stops = [[0.1, 0.25, 0.95], [0.05, 0.8, 0.95], [0.15, 0.85, 0.25], [0.98, 0.85, 0.1], [0.95, 0.15, 0.1]];
  const a = stops[i]; const b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** A number for legends and reports. */
export function formatValue(x) {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e5 || a < 1e-3) return x.toExponential(3);
  return String(Number(x.toPrecision(4)));
}

function extent(values) {
  let lo = Infinity; let hi = -Infinity; let iLo = 0; let iHi = 0;
  values.forEach((v, i) => { if (v < lo) { lo = v; iLo = i; } if (v > hi) { hi = v; iHi = i; } });
  return { lo, hi, iLo, iHi };
}

/**
 * The picture of a result: { mesh: { vertices, triangles, colors }, labels, info: { type, min, max, minAt, maxAt,
 * scale, unit } }. props: ResultType, Mode, ShowDeformed, DeformationScale (0 = a tenth of the model's size),
 * AutoRange, RangeMin, RangeMax, ShowLegend, ShowExtremes; language picks the legend's words.
 */
export function resultDisplay(data, props = {}, language = 'en') {
  const n = nodeCount(data);
  const field = fieldOf(data, props.ResultType, props.Mode);
  const P = Float64Array.from(data.nodes);
  // Model size from the undeformed nodes.
  const lo0 = [Infinity, Infinity, Infinity]; const hi0 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { lo0[c] = Math.min(lo0[c], P[3 * i + c]); hi0[c] = Math.max(hi0[c], P[3 * i + c]); }
  const D = Math.max(1e-9, Math.hypot(hi0[0] - lo0[0], hi0[1] - lo0[1], hi0[2] - lo0[2]));
  let scale = 0;
  const def = props.ShowDeformed === false ? null : deformationOf(data, props.Mode);
  if (def) {
    let umax = 0; for (let i = 0; i < n; i++) umax = Math.max(umax, Math.hypot(def[3 * i], def[3 * i + 1], def[3 * i + 2]));
    scale = Number(props.DeformationScale) > 0 ? Number(props.DeformationScale) : umax > 0 ? (0.1 * D) / umax : 0;
    for (let i = 0; i < 3 * n; i++) P[i] += scale * def[i];
  }
  const ex = extent(field.values);
  let lo = ex.lo; let hi = ex.hi;
  if (props.AutoRange === false && Number(props.RangeMax) > Number(props.RangeMin)) { lo = Number(props.RangeMin); hi = Number(props.RangeMax); }
  const span = hi - lo || 1;
  const colors = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { const c = colorOf((field.values[i] - lo) / span); colors[3 * i] = c[0]; colors[3 * i + 1] = c[1]; colors[3 * i + 2] = c[2]; }
  const vertices = Array.from(P);
  const triangles = Array.from(data.tris);
  const colorList = Array.from(colors);
  const labels = [];
  const ko = language === 'ko';
  const unit = field.unit ? ` ${field.unit}` : '';
  const size = 0.03 * D;
  const lo1 = [Infinity, Infinity, Infinity]; const hi1 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { lo1[c] = Math.min(lo1[c], P[3 * i + c]); hi1[c] = Math.max(hi1[c], P[3 * i + c]); }
  if (props.ShowLegend !== false) {
    // A colour bar beside the model (+X side, in the front plane), ticks and a title.
    const x0 = hi1[0] + 0.08 * D; const w = 0.035 * D; const y = lo1[1];
    const H = Math.max(hi1[2] - lo1[2], 0.4 * D); const z0 = lo1[2];
    const steps = 16;
    for (let s = 0; s <= steps; s++) {
      const z = z0 + (H * s) / steps; const c = colorOf(s / steps);
      const base = vertices.length / 3;
      vertices.push(x0, y, z, x0 + w, y, z);
      colorList.push(...c, ...c);
      if (s > 0) triangles.push(base - 2, base - 1, base + 1, base - 2, base + 1, base);
    }
    for (let k = 0; k <= 4; k++) labels.push({ at: [x0 + w * 1.4, y, z0 + (H * k) / 4 - size / 2], text: `${formatValue(lo + (span * k) / 4)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#202020' });
    let title = ko ? field.ko : field.en;
    if (data.kind === 'modal') { const m = modeOf(data, props.Mode); title = `${title} ${Math.max(1, Math.min(data.modes.length, Number(props.Mode) || 1))}: ${formatValue(m.frequency)} Hz`; }
    if (scale > 0) title += ko ? ` (변형 ×${formatValue(scale)})` : ` (deformation ×${formatValue(scale)})`;
    labels.push({ at: [x0, y, z0 + H + size * 1.2], text: title, size: size * 1.1, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#202020' });
  }
  const at = (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  if (props.ShowExtremes !== false && n) {
    labels.push({ at: at(ex.iHi), text: `▲ ${ko ? '최대' : 'max'} ${formatValue(ex.hi)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#b01010' });
    if (ex.iLo !== ex.iHi) labels.push({ at: at(ex.iLo), text: `▼ ${ko ? '최소' : 'min'} ${formatValue(ex.lo)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#1030b0' });
  }
  return {
    mesh: { vertices, triangles, colors: colorList }, labels,
    info: { type: field.type, unit: field.unit, min: ex.lo, max: ex.hi, minAt: at(ex.iLo), maxAt: at(ex.iHi), scale, nodes: n, triangles: data.tris.length / 3 },
  };
}

/** The nodal values as CSV (the model's boundary nodes). */
export function resultCsv(data) {
  const n = nodeCount(data);
  const head = ['node', 'x', 'y', 'z'];
  const cols = [];
  if (data.kind === 'static') {
    head.push('ux', 'uy', 'uz', 'u', 'von_mises', 'principal_max', 'principal_min', 'safety_factor');
    cols.push((i) => [data.disp[3 * i], data.disp[3 * i + 1], data.disp[3 * i + 2], Math.hypot(data.disp[3 * i], data.disp[3 * i + 1], data.disp[3 * i + 2]), data.vm[i], data.p1[i], data.p3[i], data.fos[i]]);
  } else if (data.kind === 'thermal') {
    head.push('temperature');
    cols.push((i) => [data.T[i]]);
  } else if (data.kind === 'modal') {
    data.modes.forEach((m, k) => { const p = `mode${k + 1}_${formatValue(m.frequency)}Hz`; head.push(`${p}_ux`, `${p}_uy`, `${p}_uz`); });
    cols.push((i) => data.modes.flatMap((m) => [m.shape[3 * i], m.shape[3 * i + 1], m.shape[3 * i + 2]]));
  }
  const rows = [head.join(',')];
  for (let i = 0; i < n; i++) rows.push([i + 1, data.nodes[3 * i], data.nodes[3 * i + 1], data.nodes[3 * i + 2], ...cols.flatMap((f) => f(i))].map((v) => (typeof v === 'number' ? String(Number(v.toPrecision(7))) : v)).join(','));
  return rows.join('\r\n');
}

/** The report lines of a result's summary. */
export function summaryLines(data, language = 'en') {
  const s = data?.summary;
  if (!s) return [];
  const ko = language === 'ko';
  const out = [];
  const m = s.mesh;
  if (m) out.push(ko ? `메시: 절점 ${m.nodes}개, ${m.order === 2 ? '2차' : '1차'} 사면체 ${m.elements}개, 요소 크기 ${formatValue(m.elementSize)} mm, 최저 품질 ${formatValue(m.quality)}` : `Mesh: ${m.nodes} nodes, ${m.elements} ${m.order === 2 ? 'second-order' : 'linear'} tetrahedra, element size ${formatValue(m.elementSize)} mm, worst quality ${formatValue(m.quality)}`);
  for (const mat of s.materials ?? []) out.push(ko ? `재료: ${mat.body} — ${mat.material} (E ${formatValue(mat.E)} MPa, ν ${mat.nu}, ρ ${mat.density} kg/m³, 항복 ${formatValue(mat.yield)} MPa)` : `Material: ${mat.body} — ${mat.material} (E ${formatValue(mat.E)} MPa, ν ${mat.nu}, ρ ${mat.density} kg/m³, yield ${formatValue(mat.yield)} MPa)`);
  const vec = (v) => `(${v.map(formatValue).join(', ')})`;
  if (s.kind === 'static') {
    out.push(ko ? `최대 변위: ${formatValue(s.maxDisplacement)} mm, 위치 ${vec(s.maxDisplacementAt)}` : `Max displacement: ${formatValue(s.maxDisplacement)} mm at ${vec(s.maxDisplacementAt)}`);
    out.push(ko ? `최대 폰 미제스 응력: ${formatValue(s.maxStress)} MPa, 위치 ${vec(s.maxStressAt)}` : `Max von Mises stress: ${formatValue(s.maxStress)} MPa at ${vec(s.maxStressAt)}`);
    if (s.minSafetyFactor != null) out.push(ko ? `최소 안전 계수 (항복 기준): ${formatValue(s.minSafetyFactor)}` : `Min safety factor (yield): ${formatValue(s.minSafetyFactor)}`);
    for (const t of ['von Mises stress', 'Max principal stress', 'Min principal stress']) {
      const f = fieldOf(data, t); const e = extent(f.values);
      out.push(`${ko ? f.ko : f.en}: ${ko ? '최소' : 'min'} ${formatValue(e.lo)} MPa, ${ko ? '최대' : 'max'} ${formatValue(e.hi)} MPa`);
    }
    out.push(ko ? `가한 하중 합: ${vec(s.appliedForce)} N · 반력 합: ${vec(s.reaction)} N` : `Applied load: ${vec(s.appliedForce)} N · reaction: ${vec(s.reaction)} N`);
  } else if (s.kind === 'modal') {
    s.frequencies.forEach((f, i) => out.push(ko ? `모드 ${i + 1}: ${formatValue(f)} Hz` : `Mode ${i + 1}: ${formatValue(f)} Hz`));
    if (s.totalMass) out.push(ko ? `질량: ${formatValue(s.totalMass)} kg` : `Mass: ${formatValue(s.totalMass)} kg`);
  } else if (s.kind === 'thermal') {
    out.push(ko ? `온도: 최소 ${formatValue(s.min)} °C ${vec(s.minAt)}, 최대 ${formatValue(s.max)} °C ${vec(s.maxAt)}` : `Temperature: min ${formatValue(s.min)} °C at ${vec(s.minAt)}, max ${formatValue(s.max)} °C at ${vec(s.maxAt)}`);
    out.push(ko ? `들어온 열: ${formatValue(s.heatIn)} W · 나간 열: ${formatValue(s.heatOut)} W` : `Heat in: ${formatValue(s.heatIn)} W · heat out: ${formatValue(s.heatOut)} W`);
  }
  if (s.converged === false) out.push(ko ? '경고: 해석이 수렴하지 않았습니다.' : 'Warning: the solver did not converge.');
  out.push(ko ? `계산 시간: ${s.ms} ms` : `Solve time: ${s.ms} ms`);
  return out;
}
