// FEM results as pictures and tables: the stored result data (fem-run.js) → a mesh coloured by a field (von Mises
// stress, displacement, principal stresses, safety factor, temperature, a mode shape, potentials and fields, flow
// velocity and pressure …), optionally deformed, with a colour legend and min / max markers; beam members drawn as
// thin coloured bars; the summary text for the report; CSV of the nodal values.

export const RESULT_TYPES = [
  'von Mises stress', 'Displacement', 'Displacement X', 'Displacement Y', 'Displacement Z', 'Max principal stress', 'Min principal stress', 'Safety factor',
  'Temperature', 'Mode shape', 'Buckling mode', 'Equivalent plastic strain', 'Electric potential', 'Electric field', 'Current density', 'Joule heat',
  'Velocity', 'Pressure', 'Magnetic potential', 'Magnetic flux density',
];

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
  'Buckling mode': ['좌굴 모드', 'Buckling mode', ''],
  'Equivalent plastic strain': ['등가 소성 변형률', 'Equivalent plastic strain', ''],
  'Electric potential': ['전위', 'Electric potential', 'V'],
  'Electric field': ['전기장 세기', 'Electric field strength', 'V/mm'],
  'Current density': ['전류 밀도', 'Current density', 'A/mm²'],
  'Joule heat': ['줄 열 밀도', 'Joule heat density', 'W/mm³'],
  Velocity: ['유속', 'Flow speed', 'mm/s'],
  Pressure: ['압력', 'Pressure', 'Pa'],
  'Magnetic potential': ['자기 벡터 퍼텐셜', 'Magnetic vector potential', 'Wb/m'],
  'Magnetic flux density': ['자속 밀도', 'Magnetic flux density', 'T'],
};

const STRESS_KINDS = ['static', 'thermomech', 'nonlinear', 'harmonic'];

/** The result types a result data set can show. */
export function availableTypes(data) {
  if (!data) return [];
  const t = [];
  if (data.vm) t.push('von Mises stress');
  if (data.disp) t.push('Displacement', 'Displacement X', 'Displacement Y', 'Displacement Z');
  if (data.p1) t.push('Max principal stress');
  if (data.p3) t.push('Min principal stress');
  if (data.fos) t.push('Safety factor');
  if (data.T) t.push('Temperature');
  if (data.modes) t.push(data.kind === 'buckling' ? 'Buckling mode' : 'Mode shape');
  for (const k of Object.keys(data.fields ?? {})) if (!t.includes(k)) t.push(k);
  return t;
}

/**
 * The result-type choices of an object showing a result (fem.result: its own data; a post object: its Result's
 * data): every field it has — an imported mesh's point-data names too. Without an object: the known types.
 */
export function resultTypeOptions(obj, doc) {
  const data = obj?.type === 'fem.result' ? obj.props?.Data : doc?.get?.(obj?.props?.Result)?.props?.Data;
  const t = availableTypes(data);
  return t.length ? t : RESULT_TYPES;
}

/** The vector fields of a result (3 per display node): { name: values } — displacement included. */
export function vectorFields(data, mode = 1) {
  const out = { ...(data?.vectors ?? {}) };
  if (data?.disp) out.Displacement = data.disp;
  if (data?.modes) out[data.kind === 'buckling' ? 'Buckling mode' : 'Mode shape'] = modeOf(data, mode).shape;
  return out;
}

/** The node count of a data set. */
export const nodeCount = (data) => Math.floor((data?.nodes?.length ?? 0) / 3);

/** The temperatures of a transient frame (1-based; 0 or past the end = the last), else the stored ones. */
export function temperaturesOf(data, frame = 0) {
  const f = data?.frames;
  if (!f?.length || !(Number(frame) > 0)) return data?.T;
  return f[Math.min(f.length, Number(frame)) - 1].T;
}

/** A scalar field over the nodes: { values, type, unit, ko, en } (the type falls back to one the data has). */
export function fieldOf(data, type, mode = 1, frame = 0) {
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
    case 'Temperature': values.set(temperaturesOf(data, frame)); break;
    case 'Mode shape': case 'Buckling mode': vec(modeOf(data, mode).shape, -1); break;
    default: if (data.fields?.[t]) values.set(data.fields[t]); break;
  }
  const [ko, en, unit] = RESULT_NAMES[t] ?? [t, t, ''];
  return { values, type: t, unit, ko, en };
}

export const modeOf = (data, mode) => data.modes[Math.max(0, Math.min(data.modes.length - 1, (Number(mode) || 1) - 1))];

/** Displacement used to draw the deformed shape (3 per node) or null. */
export function deformationOf(data, mode = 1) {
  if (data?.modes) return modeOf(data, mode).shape;
  if (data?.disp && STRESS_KINDS.includes(data.kind)) return data.disp;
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

export function extent(values) {
  let lo = Infinity; let hi = -Infinity; let iLo = 0; let iHi = 0;
  values.forEach((v, i) => { if (v < lo) { lo = v; iLo = i; } if (v > hi) { hi = v; iHi = i; } });
  return { lo, hi, iLo, iHi };
}

/** The bounding box diagonal of a point list (3 per point). */
export function sizeOf(P) {
  const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < P.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[i + c]); hi[c] = Math.max(hi[c], P[i + c]); }
  return { lo, hi, D: Math.max(1e-9, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])) };
}

/** The legend's title of a field (mode / factor / time added). */
export function legendTitle(data, field, props, ko) {
  let title = ko ? field.ko : field.en;
  if (data.modes && (field.type === 'Mode shape' || field.type === 'Buckling mode')) {
    const m = modeOf(data, props.Mode), k = Math.max(1, Math.min(data.modes.length, Number(props.Mode) || 1));
    title = m.factor != null ? `${title} ${k}: ${ko ? '하중 배수' : 'load factor'} ${formatValue(m.factor)}` : `${title} ${k}: ${formatValue(m.frequency)} Hz`;
  }
  if (data.frames?.length && field.type === 'Temperature') {
    const f = Number(props.Frame) > 0 ? data.frames[Math.min(data.frames.length, Number(props.Frame)) - 1] : data.frames.at(-1);
    title += ` (t = ${formatValue(f.time)} s)`;
  }
  return title;
}

/**
 * A colour bar with ticks and a title beside a box (lo1 / hi1, size D): pushes vertices, colours, triangles and labels.
 */
export function addLegend({ vertices, colorList, triangles, labels }, { lo1, hi1, D }, lo, hi, unit, title) {
  const size = 0.03 * D, span = hi - lo || 1;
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
  labels.push({ at: [x0, y, z0 + H + size * 1.2], text: title, size: size * 1.1, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#202020' });
}

/** Beam members (node pairs) as thin square bars: vertices, colours (from the node colours) and triangles appended. */
function addBars(out, P, colors, lines, width) {
  const w = width / 2;
  for (let k = 0; k + 1 < lines.length; k += 2) {
    const a = lines[k], b = lines[k + 1];
    const A = [P[3 * a], P[3 * a + 1], P[3 * a + 2]], B = [P[3 * b], P[3 * b + 1], P[3 * b + 2]];
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d) || 1, t = d.map((x) => x / L);
    const ref = Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let u = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]]; const ul = Math.hypot(...u) || 1; u = u.map((x) => (x / ul) * w);
    const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const base = out.vertices.length / 3;
    for (const [P0, n] of [[A, a], [B, b]]) for (const [cu, cv] of corners) {
      out.vertices.push(P0[0] + cu * u[0] + cv * v[0], P0[1] + cu * u[1] + cv * v[1], P0[2] + cu * u[2] + cv * v[2]);
      out.colorList.push(colors[3 * n], colors[3 * n + 1], colors[3 * n + 2]);
    }
    for (let s = 0; s < 4; s++) { const s2 = (s + 1) % 4; out.triangles.push(base + s, base + s2, base + 4 + s2, base + s, base + 4 + s2, base + 4 + s); }
  }
}

/**
 * The picture of a result: { mesh: { vertices, triangles, colors }, labels, info: { type, min, max, minAt, maxAt,
 * scale, unit } }. props: ResultType, Mode, Frame, ShowDeformed, DeformationScale (0 = a tenth of the model's size),
 * AnimationPhase (−1 … 1, the deformation's sign and share), AutoRange, RangeMin, RangeMax, ShowLegend, ShowExtremes.
 */
export function resultDisplay(data, props = {}, language = 'en') {
  const n = nodeCount(data);
  const field = fieldOf(data, props.ResultType, props.Mode, props.Frame);
  const P = Float64Array.from(data.nodes);
  const { D } = sizeOf(P);
  let scale = 0;
  const def = props.ShowDeformed === false ? null : deformationOf(data, props.Mode);
  if (def) {
    let umax = 0; for (let i = 0; i < n; i++) umax = Math.max(umax, Math.hypot(def[3 * i], def[3 * i + 1], def[3 * i + 2]));
    scale = Number(props.DeformationScale) > 0 ? Number(props.DeformationScale) : umax > 0 ? (0.1 * D) / umax : 0;
    const phase = Number.isFinite(Number(props.AnimationPhase)) ? Number(props.AnimationPhase) : 1;
    for (let i = 0; i < 3 * n; i++) P[i] += phase * scale * def[i];
  }
  const ex = extent(field.values);
  let lo = ex.lo; let hi = ex.hi;
  if (props.AutoRange === false && Number(props.RangeMax) > Number(props.RangeMin)) { lo = Number(props.RangeMin); hi = Number(props.RangeMax); }
  const span = hi - lo || 1;
  const colors = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { const c = colorOf((field.values[i] - lo) / span); colors[3 * i] = c[0]; colors[3 * i + 1] = c[1]; colors[3 * i + 2] = c[2]; }
  const out = { vertices: Array.from(P), triangles: Array.from(data.tris ?? []), colorList: Array.from(colors), labels: [] };
  if (data.lines?.length) addBars(out, P, colors, data.lines, Number(data.beamWidth) > 0 ? Math.min(Number(data.beamWidth), 0.03 * D) : 0.012 * D);
  const ko = language === 'ko';
  const unit = field.unit ? ` ${field.unit}` : '';
  const size = 0.03 * D;
  const box = sizeOf(P);
  if (props.ShowLegend !== false) {
    let title = legendTitle(data, field, props, ko);
    if (scale > 0) title += ko ? ` (변형 ×${formatValue(scale)})` : ` (deformation ×${formatValue(scale)})`;
    addLegend(out, { lo1: box.lo, hi1: box.hi, D }, lo, hi, unit, title);
  }
  const at = (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  if (props.ShowExtremes !== false && n) {
    out.labels.push({ at: at(ex.iHi), text: `▲ ${ko ? '최대' : 'max'} ${formatValue(ex.hi)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#b01010' });
    if (ex.iLo !== ex.iHi) out.labels.push({ at: at(ex.iLo), text: `▼ ${ko ? '최소' : 'min'} ${formatValue(ex.lo)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#1030b0' });
  }
  return {
    mesh: { vertices: out.vertices, triangles: out.triangles, colors: out.colorList }, labels: out.labels,
    info: { type: field.type, unit: field.unit, min: ex.lo, max: ex.hi, minAt: at(ex.iLo), maxAt: at(ex.iHi), scale, nodes: n, triangles: out.triangles.length / 3 },
  };
}

/** The nodal values as CSV (the display nodes). */
export function resultCsv(data) {
  const n = nodeCount(data);
  const head = ['node', 'x', 'y', 'z'];
  const cols = [];
  if (data.disp) { head.push('ux', 'uy', 'uz', 'u'); cols.push((i) => [data.disp[3 * i], data.disp[3 * i + 1], data.disp[3 * i + 2], Math.hypot(data.disp[3 * i], data.disp[3 * i + 1], data.disp[3 * i + 2])]); }
  for (const [key, name] of [['vm', 'von_mises'], ['p1', 'principal_max'], ['p3', 'principal_min'], ['fos', 'safety_factor'], ['T', 'temperature']]) if (data[key]) { head.push(name); cols.push((i) => [data[key][i]]); }
  for (const [name, values] of Object.entries(data.fields ?? {})) { head.push(name.toLowerCase().replace(/\s+/g, '_')); cols.push((i) => [values[i]]); }
  for (const [name, values] of Object.entries(data.vectors ?? {})) { const b = name.toLowerCase().replace(/\s+/g, '_'); head.push(`${b}_x`, `${b}_y`, `${b}_z`); cols.push((i) => [values[3 * i], values[3 * i + 1], values[3 * i + 2]]); }
  if (data.modes) {
    data.modes.forEach((m, k) => { const p = m.factor != null ? `mode${k + 1}_factor${formatValue(m.factor)}` : `mode${k + 1}_${formatValue(m.frequency)}Hz`; head.push(`${p}_ux`, `${p}_uy`, `${p}_uz`); });
    cols.push((i) => data.modes.flatMap((m) => [m.shape[3 * i], m.shape[3 * i + 1], m.shape[3 * i + 2]]));
  }
  const rows = [head.join(',')];
  for (let i = 0; i < n; i++) rows.push([i + 1, data.nodes[3 * i], data.nodes[3 * i + 1], data.nodes[3 * i + 2], ...cols.flatMap((f) => f(i))].map((v) => (typeof v === 'number' ? String(Number(v.toPrecision(7))) : v)).join(','));
  return rows.join('\r\n');
}

const KIND_NAMES = {
  static: ['정적', 'static'], modal: ['고유 진동수', 'frequency'], thermal: ['정상 열', 'steady thermal'], buckling: ['선형 좌굴', 'linear buckling'], transient: ['과도 열', 'transient thermal'],
  thermomech: ['열-구조 연성', 'thermo-mechanical'], nonlinear: ['비선형', 'nonlinear'], harmonic: ['조화 응답', 'harmonic response'], electrostatic: ['정전기', 'electrostatic'],
  current: ['전류 흐름', 'current flow'], flow: ['점성 유동', 'viscous flow'], magnetostatic: ['정자기 (2D)', 'magnetostatic (2D)'],
  electricforce: ['정전기력', 'electric force'], magnetostatic3d: ['자석 자기장 (3D)', 'magnet field (3D)'], magnetodynamic: ['와전류 (2D 조화)', 'eddy currents (2D harmonic)'], magnetodynamic3d: ['와전류 (3D 조화)', 'eddy currents (3D harmonic)'], transientflow: ['과도 점성 유동', 'transient viscous flow'],
};
export const kindName = (kind, ko) => (KIND_NAMES[kind] ?? [kind, kind])[ko ? 0 : 1];

/** The report lines of a result's summary. */
export function summaryLines(data, language = 'en') {
  const s = data?.summary;
  if (!s) return [];
  const ko = language === 'ko';
  const out = [];
  const m = s.mesh;
  const elementWord = (mm) => (data.dim === 'structure' ? (ko ? `요소 ${mm.elements}개 (보 ${mm.beams ?? 0} · 셸 ${mm.shells ?? 0})` : `${mm.elements} elements (${mm.beams ?? 0} beam, ${mm.shells ?? 0} shell)`)
    : data.dim === 'plane' ? (ko ? `${mm.order === 2 ? '2차' : '1차'} 삼각형 ${mm.elements}개` : `${mm.elements} ${mm.order === 2 ? 'second-order' : 'linear'} triangles`)
      : (ko ? `${mm.order === 2 ? '2차' : '1차'} 사면체 ${mm.elements}개` : `${mm.elements} ${mm.order === 2 ? 'second-order' : 'linear'} tetrahedra`));
  out.push(ko ? `해석 종류: ${kindName(s.kind ?? data.kind, true)}${data.dim === 'plane' ? ` (${{ stress: '평면 응력', strain: '평면 변형률', axisymmetric: '축대칭' }[data.plane?.mode] ?? '2D'})` : ''}` : `Analysis: ${kindName(s.kind ?? data.kind, false)}${data.dim === 'plane' ? ` (${{ stress: 'plane stress', strain: 'plane strain', axisymmetric: 'axisymmetric' }[data.plane?.mode] ?? '2D'})` : ''}`);
  if (m) out.push(ko ? `메시: 절점 ${m.nodes}개, ${elementWord(m)}, 요소 크기 ${formatValue(m.elementSize)} mm, 최저 품질 ${formatValue(m.quality)}` : `Mesh: ${m.nodes} nodes, ${elementWord(m)}, element size ${formatValue(m.elementSize)} mm, worst quality ${formatValue(m.quality)}`);
  if (m?.recombined) {
    const q = m.recombined, hex = q.type.startsWith('hex');
    out.push(ko ? `묶은 요소: ${hex ? '육면체' : '사각형'} ${q.count}개 (${q.type}), 해석은 ${hex ? '사면체' : '삼각형'}으로 나눠서` : `Recombined: ${q.count} ${hex ? 'hexahedra' : 'quadrilaterals'} (${q.type}), solved split into ${hex ? 'tetrahedra' : 'triangles'}`);
  }
  for (const b of m?.boundaryLayers ?? []) out.push(ko ? `경계층: ${b.layers}층, 전체 두께 ${formatValue(b.total)} mm, 프리즘 ${b.prisms}개` : `Boundary layer: ${b.layers} layers, total thickness ${formatValue(b.total)} mm, ${b.prisms} prisms`);
  for (const mat of s.materials ?? []) {
    if (mat.viscosity != null) out.push(ko ? `유체: ${mat.material} (점성 ${formatValue(mat.viscosity)} Pa·s, 밀도 ${mat.density} kg/m³)` : `Fluid: ${mat.material} (viscosity ${formatValue(mat.viscosity)} Pa·s, density ${mat.density} kg/m³)`);
    else if (mat.eps != null) out.push(ko ? `재료: ${mat.body} — ${mat.material} (비유전율 ${formatValue(mat.eps)}, 전도율 ${formatValue(mat.sigma)} S/m)` : `Material: ${mat.body} — ${mat.material} (relative permittivity ${formatValue(mat.eps)}, conductivity ${formatValue(mat.sigma)} S/m)`);
    else out.push(ko ? `재료: ${mat.body} — ${mat.material} (E ${formatValue(mat.E)} MPa, ν ${mat.nu}, ρ ${mat.density} kg/m³, 항복 ${formatValue(mat.yield)} MPa)` : `Material: ${mat.body} — ${mat.material} (E ${formatValue(mat.E)} MPa, ν ${mat.nu}, ρ ${mat.density} kg/m³, yield ${formatValue(mat.yield)} MPa)`);
  }
  const vec = (v) => `(${(v ?? []).map(formatValue).join(', ')})`;
  const kind = s.kind ?? data.kind;
  if (['static', 'thermomech', 'nonlinear'].includes(kind)) {
    out.push(ko ? `최대 변위: ${formatValue(s.maxDisplacement)} mm, 위치 ${vec(s.maxDisplacementAt)}` : `Max displacement: ${formatValue(s.maxDisplacement)} mm at ${vec(s.maxDisplacementAt)}`);
    out.push(ko ? `최대 폰 미제스 응력: ${formatValue(s.maxStress)} MPa, 위치 ${vec(s.maxStressAt)}` : `Max von Mises stress: ${formatValue(s.maxStress)} MPa at ${vec(s.maxStressAt)}`);
    if (s.minSafetyFactor != null) out.push(ko ? `최소 안전 계수 (항복 기준): ${formatValue(s.minSafetyFactor)}` : `Min safety factor (yield): ${formatValue(s.minSafetyFactor)}`);
    for (const t of ['von Mises stress', 'Max principal stress', 'Min principal stress']) {
      if (!availableTypes(data).includes(t)) continue;
      const f = fieldOf(data, t); const e = extent(f.values);
      out.push(`${ko ? f.ko : f.en}: ${ko ? '최소' : 'min'} ${formatValue(e.lo)} MPa, ${ko ? '최대' : 'max'} ${formatValue(e.hi)} MPa`);
    }
    if (s.appliedForce) out.push(ko ? `가한 하중 합: ${vec(s.appliedForce)} N · 반력 합: ${vec(s.reaction)} N` : `Applied load: ${vec(s.appliedForce)} N · reaction: ${vec(s.reaction)} N`);
    for (const sec of s.sections ?? []) out.push(ko ? `단면 힘 ${sec.name}: 힘 ${vec(sec.force)} N, 모멘트 ${vec(sec.moment)} N·mm (면적 ${formatValue(sec.area)} mm²)` : `Section ${sec.name}: force ${vec(sec.force)} N, moment ${vec(sec.moment)} N·mm (area ${formatValue(sec.area)} mm²)`);
    if (s.contact) out.push(ko ? `접촉: 힘 ${vec(s.contact.force)} N, 면적 ${formatValue(s.contact.area)} mm², 최대 압력 ${formatValue(s.contact.maxPressure)} MPa` : `Contact: force ${vec(s.contact.force)} N, area ${formatValue(s.contact.area)} mm², max pressure ${formatValue(s.contact.maxPressure)} MPa`);
    if (kind === 'thermomech') out.push(ko ? `온도: ${formatValue(s.min)} ~ ${formatValue(s.max)} °C (기준 ${formatValue(s.reference)} °C)` : `Temperature: ${formatValue(s.min)} to ${formatValue(s.max)} °C (reference ${formatValue(s.reference)} °C)`);
    if (kind === 'nonlinear') {
      out.push(ko ? `비선형: ${s.plastic ? '탄소성 재료' : '탄성 재료'}, ${s.geometric ? '큰 변형' : '작은 변형'}, 뉴턴 반복 ${s.newtonIterations}회, 항복한 요소 ${s.yieldedElements}개 (${formatValue(100 * s.plasticFraction)} %)` : `Nonlinear: ${s.plastic ? 'elastic–plastic material' : 'elastic material'}, ${s.geometric ? 'large deflection' : 'small deflection'}, ${s.newtonIterations} Newton iterations, ${s.yieldedElements} yielded elements (${formatValue(100 * s.plasticFraction)} %)`);
      if (s.failedAt != null) out.push(ko ? `하중 배수 ${formatValue(s.failedAt)} 에서 수렴하지 않았습니다 (붕괴 하중 근처).` : `Did not converge past load factor ${formatValue(s.failedAt)} (near the collapse load).`);
    }
  } else if (kind === 'modal') {
    s.frequencies.forEach((f, i) => out.push(ko ? `모드 ${i + 1}: ${formatValue(f)} Hz` : `Mode ${i + 1}: ${formatValue(f)} Hz`));
    if (s.prestressed) out.push(ko ? '하중의 응력을 고려한 고유 진동수입니다.' : 'Frequencies include the load’s prestress.');
    if (s.totalMass) out.push(ko ? `질량: ${formatValue(s.totalMass)} kg` : `Mass: ${formatValue(s.totalMass)} kg`);
  } else if (kind === 'buckling') {
    s.loadFactors.forEach((f, i) => out.push(ko ? `좌굴 모드 ${i + 1}: 하중 배수 ${formatValue(f)}` : `Buckling mode ${i + 1}: load factor ${formatValue(f)}`));
    if (s.appliedForce) out.push(ko ? `가한 하중 합: ${vec(s.appliedForce)} N → 첫 좌굴 하중 ${vec(s.appliedForce.map((x) => x * s.loadFactor))} N` : `Applied load: ${vec(s.appliedForce)} N → first buckling load ${vec(s.appliedForce.map((x) => x * s.loadFactor))} N`);
  } else if (kind === 'thermal' || kind === 'transient') {
    out.push(ko ? `온도: 최소 ${formatValue(s.min)} °C ${vec(s.minAt)}, 최대 ${formatValue(s.max)} °C ${vec(s.maxAt)}` : `Temperature: min ${formatValue(s.min)} °C at ${vec(s.minAt)}, max ${formatValue(s.max)} °C at ${vec(s.maxAt)}`);
    if (kind === 'thermal') out.push(ko ? `들어온 열: ${formatValue(s.heatIn)} W · 나간 열: ${formatValue(s.heatOut)} W` : `Heat in: ${formatValue(s.heatIn)} W · heat out: ${formatValue(s.heatOut)} W`);
    else out.push(ko ? `과도 해석: ${formatValue(s.duration)} s, 단계 ${data.frames?.length ?? 0}개 저장` : `Transient: ${formatValue(s.duration)} s, ${data.frames?.length ?? 0} steps stored`);
  } else if (kind === 'harmonic') {
    out.push(ko ? `공진 봉우리: ${formatValue(s.peakFrequency)} Hz, 최대 변위 진폭 ${formatValue(s.maxDisplacement)} mm, 최대 응력 ${formatValue(s.maxStress)} MPa (감쇠비 ${formatValue(s.damping)})` : `Peak: ${formatValue(s.peakFrequency)} Hz, max displacement amplitude ${formatValue(s.maxDisplacement)} mm, max stress ${formatValue(s.maxStress)} MPa (damping ratio ${formatValue(s.damping)})`);
    out.push(ko ? `모드: ${s.frequencies.map((f) => `${formatValue(f)} Hz`).join(', ')}` : `Modes: ${s.frequencies.map((f) => `${formatValue(f)} Hz`).join(', ')}`);
  } else if (kind === 'electrostatic' || kind === 'current') {
    out.push(ko ? `전위: ${formatValue(s.min)} ~ ${formatValue(s.max)} V, 최대 전기장 ${formatValue(s.maxField)} V/mm ${vec(s.maxFieldAt)}` : `Potential: ${formatValue(s.min)} to ${formatValue(s.max)} V, max field ${formatValue(s.maxField)} V/mm at ${vec(s.maxFieldAt)}`);
    for (const e of s.electrodes ?? []) out.push(kind === 'current' ? (ko ? `전극 ${e.name} (${formatValue(e.value)} V): 전류 ${formatValue(e.current)} A` : `Electrode ${e.name} (${formatValue(e.value)} V): current ${formatValue(e.current)} A`) : (ko ? `전극 ${e.name} (${formatValue(e.value)} V): 전하 ${formatValue(e.charge)} C` : `Electrode ${e.name} (${formatValue(e.value)} V): charge ${formatValue(e.charge)} C`));
    if (s.capacitance != null) out.push(ko ? `정전 용량: ${formatValue(s.capacitance * 1e12)} pF (에너지 ${formatValue(s.energy)} J)` : `Capacitance: ${formatValue(s.capacitance * 1e12)} pF (energy ${formatValue(s.energy)} J)`);
    if (s.resistance != null) out.push(ko ? `저항: ${formatValue(s.resistance)} Ω (줄 열 ${formatValue(s.power)} W)` : `Resistance: ${formatValue(s.resistance)} Ω (Joule power ${formatValue(s.power)} W)`);
  } else if (kind === 'flow') {
    out.push(ko ? `최대 유속: ${formatValue(s.maxVelocity)} mm/s, 위치 ${vec(s.maxVelocityAt)} · 레이놀즈 수 ${formatValue(s.reynolds)}` : `Max speed: ${formatValue(s.maxVelocity)} mm/s at ${vec(s.maxVelocityAt)} · Reynolds number ${formatValue(s.reynolds)}`);
    for (const f of s.flowRates ?? []) out.push(ko ? `유량 ${f.name}: ${formatValue(f.rate)} ${data.dim === 'plane' ? 'mm²/s' : 'mm³/s'}` : `Flow rate ${f.name}: ${formatValue(f.rate)} ${data.dim === 'plane' ? 'mm²/s' : 'mm³/s'}`);
    if (s.inertia) {
      if (s.inertiaLine) out.push(s.inertiaLine[ko ? 'ko' : 'en']);
      if (s.reynolds > 2000) out.push(ko ? '경고: 레이놀즈 수가 커서 난류일 수 있습니다 (층류 모델).' : 'Warning: the Reynolds number is high enough for turbulence (laminar model).');
    } else if (s.reynolds > 10) out.push(ko ? '경고: 레이놀즈 수가 커서 점성 유동(저속) 가정이 맞지 않을 수 있습니다. 해석기의 "관성 포함"을 켜 보세요.' : 'Warning: the Reynolds number is high for a viscous (slow) flow model. Try the solver option "Inertia".');
  } else if (kind === 'magnetostatic') {
    out.push(ko ? `최대 자속 밀도: ${formatValue(s.maxB)} T, 위치 ${vec(s.maxBAt)} · 에너지 ${formatValue(s.energy)} J/m` : `Max flux density: ${formatValue(s.maxB)} T at ${vec(s.maxBAt)} · energy ${formatValue(s.energy)} J/m`);
  }
  for (const l of s.extraLines?.[ko ? 'ko' : 'en'] ?? []) out.push(l);
  if (s.converged === false) out.push(ko ? '경고: 해석이 수렴하지 않았습니다.' : 'Warning: the solver did not converge.');
  out.push(ko ? `계산 시간: ${s.ms} ms` : `Solve time: ${s.ms} ms`);
  return out;
}

/** The headline of a solved result (the notification after a solve). */
export function headline(s, ko) {
  const T = (k, e) => (ko ? k : e);
  if (s.headline) return ko ? s.headline.ko : s.headline.en;
  switch (s.kind) {
    case 'static': case 'thermomech': case 'nonlinear': return T(`최대 응력 ${formatValue(s.maxStress)} MPa · 최대 변위 ${formatValue(s.maxDisplacement)} mm`, `Max stress ${formatValue(s.maxStress)} MPa · max displacement ${formatValue(s.maxDisplacement)} mm`);
    case 'modal': return T(`1차 고유 진동수 ${formatValue(s.frequencies[0])} Hz`, `First natural frequency ${formatValue(s.frequencies[0])} Hz`);
    case 'buckling': return T(`첫 좌굴 하중 배수 ${formatValue(s.loadFactor)}`, `First buckling load factor ${formatValue(s.loadFactor)}`);
    case 'harmonic': return T(`공진 ${formatValue(s.peakFrequency)} Hz · 최대 진폭 ${formatValue(s.maxDisplacement)} mm`, `Peak ${formatValue(s.peakFrequency)} Hz · max amplitude ${formatValue(s.maxDisplacement)} mm`);
    case 'electrostatic': return s.capacitance != null ? T(`정전 용량 ${formatValue(s.capacitance * 1e12)} pF`, `Capacitance ${formatValue(s.capacitance * 1e12)} pF`) : T(`최대 전기장 ${formatValue(s.maxField)} V/mm`, `Max field ${formatValue(s.maxField)} V/mm`);
    case 'current': return s.resistance != null ? T(`저항 ${formatValue(s.resistance)} Ω`, `Resistance ${formatValue(s.resistance)} Ω`) : T(`최대 전기장 ${formatValue(s.maxField)} V/mm`, `Max field ${formatValue(s.maxField)} V/mm`);
    case 'flow': return T(`최대 유속 ${formatValue(s.maxVelocity)} mm/s`, `Max speed ${formatValue(s.maxVelocity)} mm/s`);
    case 'magnetostatic': return T(`최대 자속 밀도 ${formatValue(s.maxB)} T`, `Max flux density ${formatValue(s.maxB)} T`);
    default: return T(`온도 ${formatValue(s.min)} ~ ${formatValue(s.max)} °C`, `Temperature ${formatValue(s.min)} to ${formatValue(s.max)} °C`);
  }
}
