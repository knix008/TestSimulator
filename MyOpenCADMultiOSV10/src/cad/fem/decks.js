// Input decks for external finite element solvers and readers of their answers (no kernel, no DOM):
//   structural deck (.inp)      nodes, C3D4 / C3D10 elements, sets, materials, a static, frequency, buckling or
//                               steady heat step with boundary conditions and nodal loads; answers: the .frd
//                               result file (DISP, STRESS, NDTEMP blocks)
//   bulk data deck (.bdf)       free-field GRID / CTETRA / MAT1 / PSOLID / SPC / FORCE cards for linear statics
//                               (SOL 101) or modes (SOL 103); answers: the .f06 listing's displacement table
//   compact text decks (z88*)   z88i1.txt (structure), z88i2.txt (constraints and loads), z88i5.txt (no surface
//                               loads), z88mat.txt / z88elp.txt / mat files and z88man.txt; answers: z88o2.txt
//   multiphysics case (.sif)    case.sif plus mesh.header / mesh.nodes / mesh.elements / mesh.boundary (boundary
//                               ids per CAD face) for elasticity, heat, electrostatics, flow (Navier–Stokes) and
//                               magnetodynamics; answers: VTU files (cad/fem/meshio.js reads them)
//
// Deck data (the analysis meshed and its conditions resolved to nodes): { nodes (3·nn), npe (4 | 10), elements,
// elemBody, bodies: [{ name, material: { E, nu, density, conductivity, expansion, eps, sigma, mur, curve?, ratio? } }],
// fixed (Uint8 3·nn), value (3·nn), forces (3·nn), temperatures: Map node → °C, heat (nn, W), sets: [{ name, kind:
// 'node' | 'element', ids }], analysis: 'static' | 'frequency' | 'buckling' | 'thermal', modes, title,
// boundaries: [{ id, name, faces: [{ nodes (npf ids), elem }] }] }.
//
// Units in the decks: mm, N, MPa (t/mm³ densities), °C, W.

const n6 = (x) => { const v = Number(x); if (!Number.isFinite(v)) return '0.'; const s = String(Number(v.toPrecision(10))); return /[.eE]/.test(s) ? s : `${s}.`; };
const safe = (s) => String(s ?? '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'SET';

/** Lines of ids (1-based), at most `per` a line, continued with a trailing comma. */
function idLines(ids, per = 16) {
  const out = [];
  for (let i = 0; i < ids.length; i += per) out.push(ids.slice(i, i + per).map((x) => x + 1).join(', ') + (i + per < ids.length ? ',' : ''));
  return out;
}

const elementCount = (d) => Math.floor(d.elements.length / d.npe);

/** The nodes of each body (for *ELSET / sections). */
function bodyElements(d) {
  const out = d.bodies.map(() => []);
  for (let e = 0; e < elementCount(d); e++) out[d.elemBody?.[e] ?? 0]?.push(e);
  return out;
}

// ───────────────────────── structural deck (.inp)

/** The structural input deck of deck data. */
export function writeStructuralDeck(d) {
  const L = ['*HEADING', String(d.title ?? 'analysis').replace(/\n/g, ' '), '** Written by MyOpenCAD', '*NODE, NSET=NALL'];
  const nn = d.nodes.length / 3, npe = d.npe, type = npe === 10 ? 'C3D10' : 'C3D4', thermal = d.analysis === 'thermal';
  for (let i = 0; i < nn; i++) L.push(`${i + 1}, ${n6(d.nodes[3 * i])}, ${n6(d.nodes[3 * i + 1])}, ${n6(d.nodes[3 * i + 2])}`);
  const byBody = bodyElements(d);
  byBody.forEach((list, b) => {
    if (!list.length) return;
    L.push(`*ELEMENT, TYPE=${thermal ? (npe === 10 ? 'DC3D10' : 'DC3D4') : type}, ELSET=${safe(`BODY_${b + 1}`)}`);
    for (const e of list) { const items = [e + 1, ...Array.from({ length: npe }, (_, a) => d.elements[npe * e + a] + 1)]; for (let j = 0; j < items.length; j += 16) L.push(items.slice(j, j + 16).join(', ') + (j + 16 < items.length ? ',' : '')); }
  });
  for (const s of d.sets ?? []) {
    if (!s.ids?.length) continue;
    L.push(s.kind === 'element' ? `*ELSET, ELSET=${safe(s.name)}` : `*NSET, NSET=${safe(s.name)}`, ...idLines(Array.from(s.ids)));
  }
  d.bodies.forEach((body, b) => {
    const m = body.material ?? {}, name = safe(`MAT_${b + 1}_${body.name ?? ''}`);
    L.push(`*MATERIAL, NAME=${name}`, '*ELASTIC', `${n6(m.E ?? 210000)}, ${n6(m.nu ?? 0.3)}`, '*DENSITY', n6((Number(m.density) || 7850) * 1e-12));
    if (m.expansion) L.push('*EXPANSION', n6(m.expansion * 1e-6));
    if (thermal || m.conductivity) L.push('*CONDUCTIVITY', n6(m.conductivity ?? 50), '*SPECIFIC HEAT', n6((Number(m.specificHeat) || 486) * 1e6));
    if (m.curve?.length) { L.push('*PLASTIC'); for (const [eps, sig] of m.curve) L.push(`${n6(sig)}, ${n6(eps)}`); }
    else if (m.yield > 0 && d.analysis === 'nonlinear') L.push('*PLASTIC', `${n6(m.yield)}, 0.`);
    if (byBody[b]?.length) L.push(`*SOLID SECTION, ELSET=${safe(`BODY_${b + 1}`)}, MATERIAL=${name}`);
  });
  L.push('*STEP' + (d.analysis === 'nonlinear' ? ', NLGEOM, INC=100' : ''));
  if (thermal) L.push('*HEAT TRANSFER, STEADY STATE');
  else if (d.analysis === 'frequency') L.push('*FREQUENCY', String(Math.max(1, d.modes ?? 6)));
  else if (d.analysis === 'buckling') L.push('*BUCKLE', String(Math.max(1, d.modes ?? 4)));
  else if (d.analysis === 'nonlinear') L.push('*STATIC', '0.1, 1.0, 1e-5, 0.25');
  else L.push('*STATIC');
  if (thermal) {
    if (d.temperatures?.size) { L.push('*BOUNDARY'); for (const [n, T] of d.temperatures) L.push(`${n + 1}, 11, 11, ${n6(T)}`); }
    // Units mm, N, s: power in mW (N·mm/s), so a flux in W/mm² is ×1000 and a film coefficient in W/(m²·K) ×0.001.
    // Face loads go on element faces (S/F + the tetrahedron's face number: 1 = 1-2-3, 2 = 1-4-2, 3 = 2-4-3, 4 = 3-4-1).
    const loads = d.faceLoads ?? [];
    if (loads.length) {
      const TF = [[0, 1, 2], [0, 3, 1], [1, 3, 2], [2, 3, 0]];
      const faceOf = (fl) => {
        const want = fl.corners.slice().sort((x, y) => x - y).join();
        const k = TF.findIndex((t) => t.map((a) => d.elements[d.npe * fl.elem + a]).sort((x, y) => x - y).join() === want);
        return k + 1;
      };
      const flux = [], film = [];
      for (const fl of loads) {
        const k = faceOf(fl);
        if (!k) continue;
        if (fl.flux != null) flux.push(`${fl.elem + 1}, S${k}, ${n6(fl.flux * 1e3)}`);
        else if (fl.h > 0) film.push(`${fl.elem + 1}, F${k}, ${n6(fl.ambient)}, ${n6(fl.h * 1e-3)}`);
      }
      if (flux.length) L.push('*DFLUX', ...flux);
      if (film.length) L.push('*FILM', ...film);
    } else {
      const heat = d.heat ?? [];
      const rows = []; for (let n = 0; n < heat.length; n++) if (heat[n]) rows.push(`${n + 1}, 11, ${n6(heat[n] * 1e3)}`);
      if (rows.length) L.push('*CFLUX', ...rows);
    }
    L.push('*NODE FILE', 'NT', '*EL FILE', 'HFL');
  } else {
    const bc = [];
    for (let n = 0; n < nn; n++) for (let c = 0; c < 3; c++) if (d.fixed[3 * n + c]) bc.push(`${n + 1}, ${c + 1}, ${c + 1}, ${n6(d.value[3 * n + c])}`);
    if (bc.length) L.push('*BOUNDARY', ...bc);
    const ld = [];
    if (d.analysis !== 'frequency') for (let n = 0; n < nn; n++) for (let c = 0; c < 3; c++) { const f = d.forces?.[3 * n + c]; if (f && !d.fixed[3 * n + c]) ld.push(`${n + 1}, ${c + 1}, ${n6(f)}`); }
    if (ld.length) L.push('*CLOAD', ...ld);
    L.push('*NODE FILE', 'U', '*EL FILE', 'S');
  }
  L.push('*END STEP');
  return L.join('\n') + '\n';
}

/**
 * Reads a result (.frd) file: nodes, elements (tet4 / tet10) and the nodal blocks (DISP → Displacement, STRESS →
 * von Mises stress and the six components, NDTEMP → Temperature; the last step of each). Returns mesh exchange data
 * { nodes, cells, groups, pointData } with nodes renumbered from 0.
 */
export function readFrd(text) {
  const lines = String(text).split(/\r?\n/);
  const ids = new Map(), xyz = [], cellList = [];
  const blocks = {};
  const fl = (s, a, b) => Number(s.slice(a, b));
  // A frequency step: each result set's header "100CL <set> <frequency> … <mode>MODAL"; the shapes kept are mode 1's.
  const frequencies = [];
  let mode = 0;
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const cl = /^\s+100CL\s+\d+\s+(\S+)\s+\d+\s+\d+\s+(\d+)MODAL/.exec(l);
    if (cl) { mode = Number(cl[2]); frequencies[mode - 1] = Number(cl[1]); } else if (/^\s+100CL/.test(l)) mode = 0;
    if (/^\s+2C/.test(l)) {
      i++;
      while (i < lines.length && !/^\s-3/.test(lines[i])) {
        const r = lines[i];
        if (/^\s-1/.test(r)) { const id = Number(r.slice(3, 13)); const v = r.length >= 49 ? [fl(r, 13, 25), fl(r, 25, 37), fl(r, 37, 49)] : r.slice(13).trim().split(/\s+/).map(Number); ids.set(id, xyz.length / 3); xyz.push(...v.slice(0, 3)); }
        i++;
      }
    } else if (/^\s+3C/.test(l)) {
      i++;
      while (i < lines.length && !/^\s-3/.test(lines[i])) {
        const r = lines[i];
        if (/^\s-1/.test(r)) {
          const t = r.trim().split(/\s+/).map(Number), etype = t[2];
          const k = etype === 6 ? 10 : etype === 3 ? 4 : 0;
          const conn = [];
          i++;
          while (i < lines.length && /^\s-2/.test(lines[i])) { conn.push(...lines[i].trim().split(/\s+/).slice(1).map(Number)); i++; }
          if (k && conn.length >= k) cellList.push({ type: k === 10 ? 'tet10' : 'tet4', nodes: conn.slice(0, k) });
          continue;
        }
        i++;
      }
    } else if (/^\s+-4\s+(\S+)/.test(l)) {
      const name = /^\s+-4\s+(\S+)/.exec(l)[1];
      const vals = new Map();
      i++;
      while (i < lines.length && !/^\s-3/.test(lines[i])) {
        const r = lines[i];
        if (/^\s-1/.test(r)) {
          const id = Number(r.slice(3, 13));
          const v = []; for (let p = 13; p + 12 <= r.length; p += 12) v.push(fl(r, p, p + 12));
          vals.set(id, v.length ? v : r.slice(13).trim().split(/\s+/).map(Number));
        }
        i++;
      }
      if (!(mode > 1 && blocks[name])) blocks[name] = vals;
    }
    i++;
  }
  const nn = xyz.length / 3, nodes = Float64Array.from(xyz);
  const map = (n) => ids.get(n) ?? 0;
  const by = new Map();
  for (const c of cellList) { if (!by.has(c.type)) by.set(c.type, []); by.get(c.type).push(...c.nodes.map(map)); }
  const cells = [...by].map(([type, conn]) => ({ type, conn: Int32Array.from(conn) }));
  const pointData = {};
  const field = (vals, comps, f) => { const out = new Float64Array(comps * nn); for (const [id, v] of vals) { const k = ids.get(id); if (k == null) continue; const r = f(v); for (let c = 0; c < comps; c++) out[comps * k + c] = r[c] ?? 0; } return out; };
  if (blocks.DISP) pointData.Displacement = { components: 3, values: field(blocks.DISP, 3, (v) => v) };
  if (blocks.STRESS) {
    pointData['von Mises stress'] = { components: 1, values: field(blocks.STRESS, 1, (s) => [Math.sqrt(0.5 * ((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) + 3 * ((s[3] ?? 0) ** 2 + (s[4] ?? 0) ** 2 + (s[5] ?? 0) ** 2))]) };
    pointData.Stress = { components: 6, values: field(blocks.STRESS, 6, (s) => s) };
  }
  if (blocks.NDTEMP) pointData.Temperature = { components: 1, values: field(blocks.NDTEMP, 1, (v) => v) };
  if (pointData.Stress) delete pointData.Stress;   // six components: kept as von Mises only (exchange data is 1 or 3)
  return { nodes, cells, groups: [], pointData, ...(frequencies.length ? { frequencies: frequencies.filter((f) => f != null) } : {}) };
}

// ───────────────────────── bulk data deck (.bdf)

/** A linear static (SOL 101) or modal (SOL 103) bulk data deck in free-field format. */
export function writeBulkDeck(d) {
  const modal = d.analysis === 'frequency';
  const L = [`$ ${String(d.title ?? 'analysis').replace(/\n/g, ' ')}`, '$ Written by MyOpenCAD', `SOL ${modal ? 103 : 101}`, 'CEND', `TITLE = ${String(d.title ?? 'analysis').slice(0, 60)}`, 'ECHO = NONE', 'DISPLACEMENT(PRINT) = ALL', 'STRESS(PRINT) = ALL', 'SPC = 1'];
  if (modal) L.push('METHOD = 10'); else L.push('LOAD = 2');
  L.push('BEGIN BULK', 'PARAM,POST,-1');
  const nn = d.nodes.length / 3;
  for (let i = 0; i < nn; i++) L.push(`GRID,${i + 1},,${n6(d.nodes[3 * i])},${n6(d.nodes[3 * i + 1])},${n6(d.nodes[3 * i + 2])}`);
  const npe = d.npe;
  for (let e = 0; e < elementCount(d); e++) {
    const n = Array.from({ length: npe }, (_, a) => d.elements[npe * e + a] + 1), pid = (d.elemBody?.[e] ?? 0) + 1;
    if (npe === 10) { L.push(`CTETRA,${e + 1},${pid},${n.slice(0, 6).join(',')},+`); L.push(`+,${n.slice(6).join(',')}`); } else L.push(`CTETRA,${e + 1},${pid},${n.join(',')}`);
  }
  d.bodies.forEach((body, b) => {
    const m = body.material ?? {};
    L.push(`MAT1,${b + 1},${n6(m.E ?? 210000)},,${n6(m.nu ?? 0.3)},${n6((Number(m.density) || 7850) * 1e-12)},${n6((Number(m.expansion) || 0) * 1e-6)}`);
    L.push(`PSOLID,${b + 1},${b + 1}`);
  });
  for (let n = 0; n < nn; n++) {
    const dofs = [0, 1, 2].filter((c) => d.fixed[3 * n + c]);
    if (!dofs.length) continue;
    const vals = dofs.map((c) => d.value[3 * n + c]);
    if (vals.every((v) => !v)) L.push(`SPC1,1,${dofs.map((c) => c + 1).join('')},${n + 1}`);
    else for (const c of dofs) L.push(`SPC,1,${n + 1},${c + 1},${n6(d.value[3 * n + c])}`);
  }
  if (modal) L.push(`EIGRL,10,,,${Math.max(1, d.modes ?? 6)}`);
  else for (let n = 0; n < nn; n++) {
    const f = [d.forces?.[3 * n] ?? 0, d.forces?.[3 * n + 1] ?? 0, d.forces?.[3 * n + 2] ?? 0];
    const mag = Math.hypot(...f);
    if (mag > 0) L.push(`FORCE,2,${n + 1},0,${n6(mag)},${n6(f[0] / mag)},${n6(f[1] / mag)},${n6(f[2] / mag)}`);
  }
  L.push('ENDDATA');
  return L.join('\n') + '\n';
}

/** The displacement table of an .f06 listing: Map grid id → [T1, T2, T3]. */
/** The natural frequencies (Hz, by mode) of a bulk data listing's real eigenvalue table. */
export function readF06Frequencies(text) {
  const out = [];
  let inTable = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (/R\s+E\s+A\s+L\s+E\s+I\s+G\s+E\s+N\s+V\s+A\s+L\s+U\s+E\s+S/.test(line)) { inTable = true; continue; }
    if (!inTable) continue;
    const m = /^\s*(\d+)\s+\d+\s+(\S+)\s+(\S+)\s+(\S+)/.exec(line);
    if (m && Number.isFinite(Number(m[4]))) out[Number(m[1]) - 1] = Number(m[4]);
    else if (out.length && /\S/.test(line) && !/MODE|NUMBER|ORDER/.test(line)) break;
  }
  return out.filter((f) => f != null);
}

/** The displacements of a bulk data listing by grid id; a frequency run has none, so mode 1's eigenvector instead. */
export function readF06(text) {
  const out = new Map(), mode1 = new Map();
  let into = null, eigenTables = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (/E\s+I\s+G\s+E\s+N\s+V\s+E\s+C\s+T\s+O\s+R/.test(line)) { into = ++eigenTables === 1 ? mode1 : null; continue; }
    if (/D\s*I\s*S\s*P\s*L\s*A\s*C\s*E\s*M\s*E\s*N\s*T/.test(line)) { into = out; continue; }
    if (into && /S\s*T\s*R\s*E\s*S\s*S|F\s*O\s*R\s*C\s*E|E\s*I\s*G\s*E\s*N/.test(line)) into = null;
    if (!into) continue;
    // "id G T1 T2 T3 …" (point type) or "id CS T1 T2 T3 …" (the output coordinate system, as the packaged bulk data
    // program prints it).
    const m = /^\s*(\d+)\s+(?:G|\d+)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][-+]?\d+)?)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][-+]?\d+)?)\s+([-+]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][-+]?\d+)?)(?=\s|$)/.exec(line);
    if (m) into.set(Number(m[1]), [Number(m[2]), Number(m[3]), Number(m[4])].map((x) => (Number.isFinite(x) ? x : 0)));
  }
  return out.size ? out : mode1;
}

// ───────────────────────── compact text decks (z88*.txt)

/**
 * The compact structural text decks: { 'z88i1.txt', 'z88i2.txt', 'z88i5.txt', 'z88mat.txt', 'z88elp.txt',
 * '51.txt' …, 'z88man.txt' } — solid tetrahedra (type 16: 10 nodes, 17: 4 nodes), one material per body.
 */
/** The compact decks' 10-node tetrahedron, from ours (the structural deck's): its node k is our node Z88_TET10[k]. */
export const Z88_TET10 = [0, 1, 2, 3, 4, 5, 6, 8, 9, 7];

export function writeCompactDecks(d) {
  const nn = d.nodes.length / 3, npe = d.npe, ne = elementCount(d), type = npe === 10 ? 16 : 17;
  const i1 = [`3 ${nn} ${ne} ${3 * nn} 0 0 0 0 0   ${String(d.title ?? 'analysis').slice(0, 40)}`];
  for (let i = 0; i < nn; i++) i1.push(`${i + 1} 3 ${n6(d.nodes[3 * i])} ${n6(d.nodes[3 * i + 1])} ${n6(d.nodes[3 * i + 2])}`);
  // Its 10-node tetrahedron puts the edges to the fourth corner as 2-4, 3-4, 4-1 (ours: 1-4, 2-4, 3-4).
  const order = npe === 10 ? Z88_TET10 : [0, 1, 2, 3];
  for (let e = 0; e < ne; e++) { i1.push(`${e + 1} ${type}`); i1.push(order.map((a) => d.elements[npe * e + a] + 1).join(' ')); }
  const bc = [];
  for (let n = 0; n < nn; n++) for (let c = 0; c < 3; c++) {
    if (d.fixed[3 * n + c]) bc.push(`${n + 1} ${c + 1} 2 ${n6(d.value[3 * n + c])}`);
    else if (d.forces?.[3 * n + c]) bc.push(`${n + 1} ${c + 1} 1 ${n6(d.forces[3 * n + c])}`);
  }
  const byBody = bodyElements(d);
  const ranges = [];
  byBody.forEach((list, b) => { if (list.length) ranges.push([Math.min(...list) + 1, Math.max(...list) + 1, b]); });
  const files = {
    'z88i1.txt': i1.join('\n') + '\n',
    'z88i2.txt': [String(bc.length), ...bc].join('\n') + '\n',
    'z88i5.txt': '0\n',
    'z88mat.txt': [String(ranges.length), ...ranges.map(([a, b, k]) => `${a} ${b} ${51 + k}.txt`)].join('\n') + '\n',
    // Per element range: cross-section values (unused by solids: 12 zeros) and the integration orders (stiffness,
    // stresses), 4 points for the 10-node tetrahedron and 1 for the 4-node one.
    'z88elp.txt': [String(ranges.length), ...ranges.map(([a, b]) => `${a} ${b} 0 0 0 0 0 0 0 0 0 0 0 0`)].join('\n') + '\n',
    'z88int.txt': [String(ranges.length), ...ranges.map(([a, b]) => `${a} ${b} ${npe === 10 ? 4 : 1} ${npe === 10 ? 4 : 1}`)].join('\n') + '\n',
    // Memory limits sized for this mesh (the solver allocates them once).
    'z88.dyn': compactLimits(nn, ne, npe, bc.length, ranges.length),
    'z88man.txt': ['DYNAMIC START', '  GLOBAL START', '    IBFLAG 0', '    IPFLAG 0', '    IHFLAG 0', '  GLOBAL END', '  SOLVER START', '    MAXIT 10000', '    EPS 1e-7', '    RALPHA 0.0001', '    ROMEGA 1.1', '    MAXPR 10000000', '  SOLVER END', '  STRESS START', '    KDFLAG 0', '    ISFLAG 1', '  STRESS END', 'DYNAMIC END'].join('\n') + '\n',
  };
  d.bodies.forEach((body, b) => { const m = body.material ?? {}; files[`${51 + b}.txt`] = `${n6(m.E ?? 210000)} ${n6(m.nu ?? 0.3)}\n`; });
  return files;
}

function compactLimits(nn, ne, npe, nbc, nmat) {
  const lim = (x, floor) => Math.max(floor, Math.ceil(x * 1.2) + 100);
  const rows = [['MAXGS', lim(3 * nn * 90, 6000000)], ['MAXKOI', lim(npe * ne, 1200000)], ['MAXK', lim(nn, 60000)], ['MAXE', lim(ne, 300000)], ['MAXNFG', lim(3 * nn, 200000)],
    ['MAXMAT', lim(nmat, 32)], ['MAXPEL', lim(nmat, 32)], ['MAXJNT', 32], ['MAXPR', 10000], ['MAXRBD', lim(nbc, 15000)], ['MAXIEZ', lim(3 * nn * 90, 6000000)], ['MAXGP', lim(5 * ne, 2000000)]];
  return ['DYNAMIC START', 'LANGUAGE', 'ENGLISH', '  NET START', '    MAXSE  40000', '    MAXESS   800', '    MAXKSS  4000', '    MAXAN     15', '  NET END', '  COMMON START', ...rows.map(([k, v]) => `    ${k} ${v}`), '  COMMON END', '  CUTKEE START', '    MAXGRA  200', '    MAXNDL 1000', '  CUTKEE END', 'DYNAMIC END'].join('\n') + '\n';
}

/** The displacement table of z88o2.txt: Map node → [U1, U2, U3]. */
export function readCompactDisplacements(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t.length < 4 || !/^\d+$/.test(t[0])) continue;
    const v = t.slice(1, 4).map(Number);
    if (v.every(Number.isFinite)) out.set(Number(t[0]), v);
  }
  return out;
}

// ───────────────────────── multiphysics case (.sif + mesh files)

/** Element type codes of the mesh files. */
const MESH_CODE = { 4: 504, 10: 510, 3: 303, 6: 306 };

/**
 * The mesh files of deck data: mesh.header, mesh.nodes, mesh.elements (body = body index + 1), mesh.boundary (one
 * line per boundary triangle with its boundary id and parent element).
 */
export function writeMeshFiles(d) {
  const nn = d.nodes.length / 3, npe = d.npe, ne = elementCount(d);
  const nodes = []; for (let i = 0; i < nn; i++) nodes.push(`${i + 1} -1 ${n6(d.nodes[3 * i])} ${n6(d.nodes[3 * i + 1])} ${n6(d.nodes[3 * i + 2])}`);
  const els = []; for (let e = 0; e < ne; e++) els.push(`${e + 1} ${(d.elemBody?.[e] ?? 0) + 1} ${MESH_CODE[npe]} ${Array.from({ length: npe }, (_, a) => d.elements[npe * e + a] + 1).join(' ')}`);
  const bnd = []; let nb = 0, npf = 3;
  for (const b of d.boundaries ?? []) for (const f of b.faces) { npf = f.nodes.length; nb++; bnd.push(`${nb} ${b.id} ${f.elem + 1} 0 ${MESH_CODE[npf]} ${f.nodes.map((x) => x + 1).join(' ')}`); }
  const types = [[MESH_CODE[npe], ne]];
  if (nb) types.push([MESH_CODE[npf], nb]);
  return {
    'mesh.header': [`${nn} ${ne} ${nb}`, String(types.length), ...types.map(([c, k]) => `${c} ${k}`)].join('\n') + '\n',
    'mesh.nodes': nodes.join('\n') + '\n',
    'mesh.elements': els.join('\n') + '\n',
    'mesh.boundary': bnd.join('\n') + (bnd.length ? '\n' : ''),
  };
}

const SIF_SOLVERS = {
  elasticity: ['Equation = Linear elasticity', 'Procedure = "StressSolve" "StressSolver"', 'Variable = -dofs 3 Displacement', 'Calculate Stresses = True'],
  heat: ['Equation = Heat Equation', 'Procedure = "HeatSolve" "HeatSolver"', 'Variable = Temperature'],
  electrostatic: ['Equation = Electrostatics', 'Procedure = "StatElecSolve" "StatElecSolver"', 'Variable = Potential', 'Calculate Electric Field = True', 'Calculate Electric Energy = True'],
  electricforce: ['Equation = Electric Force', 'Procedure = "ElectricForce" "StatElecForce"', 'Exec Solver = After Timestep'],
  flow: ['Equation = Navier-Stokes', 'Procedure = "FlowSolve" "FlowSolver"', 'Variable = Flow Solution[Velocity:3 Pressure:1]', 'Stabilization Method = Stabilized', 'Nonlinear System Max Iterations = 30', 'Nonlinear System Newton After Iterations = 5'],
  magnetodynamic: ['Equation = MGDynamics', 'Procedure = "MagnetoDynamics" "WhitneyAVSolver"', 'Variable = AV', 'Linear System Iterative Method = BiCGStabl'],
  flux: ['Equation = Flux Solver', 'Procedure = "FluxSolver" "FluxSolver"', 'Calculate Grad = True', 'Target Variable = Temperature'],
};

/**
 * The case file: Header, Simulation (steady or transient), Constants (the vacuum permittivity), a Body and Material
 * per body, the Solvers of the chosen equations (plus a VTU output solver), Equation 1 and the boundary conditions
 * [{ boundaries: [ids], lines: ['Displacement 1 = 0', …], name }], initial conditions [{ lines }].
 */
export function writeCase({ title = 'analysis', equations = ['elasticity'], bodies = [], conditions = [], initial = [], transient = null, eps0 = 8.8541878128e-12, frequency = 0 } = {}) {
  const L = ['! Written by MyOpenCAD', 'Header', '  CHECK KEYWORDS Warn', '  Mesh DB "." "."', '  Include Path ""', '  Results Directory ""', 'End', '', 'Simulation', '  Coordinate System = Cartesian 3D', '  Coordinate Scaling = 0.001', `  Simulation Type = ${transient ? 'Transient' : 'Steady state'}`];
  if (transient) L.push('  Timestepping Method = BDF', '  BDF Order = 2', `  Timestep Sizes = ${n6(transient.dt)}`, `  Timestep Intervals = ${transient.steps}`, '  Output Intervals = 1');
  else L.push('  Steady State Max Iterations = 1');
  L.push(`  Post File = ${String(title).replace(/[^A-Za-z0-9_]+/g, '_') || 'case'}.vtu`, 'End', '', 'Constants', `  Permittivity of Vacuum = ${n6(eps0)}`, '  Gravity(4) = 0 0 -1 9.82', 'End', '');
  const hasInit = initial.length > 0;
  bodies.forEach((b, i) => {
    L.push(`Body ${i + 1}`, `  Target Bodies(1) = ${i + 1}`, `  Name = "${String(b.name ?? `Body ${i + 1}`).replace(/"/g, '')}"`, '  Equation = 1', `  Material = ${i + 1}`);
    if (hasInit) L.push('  Initial Condition = 1');
    L.push('End', '');
  });
  bodies.forEach((b, i) => {
    const m = b.material ?? {};
    L.push(`Material ${i + 1}`, `  Name = "${String(m.name ?? `Material ${i + 1}`).replace(/"/g, '')}"`, `  Youngs Modulus = ${n6((m.E ?? 210000) * 1e6)}`, `  Poisson Ratio = ${n6(m.nu ?? 0.3)}`, `  Density = ${n6(m.density ?? 7850)}`,
      `  Heat Conductivity = ${n6(m.conductivity ?? 50)}`, `  Heat Capacity = ${n6(m.specificHeat ?? 486)}`, `  Relative Permittivity = ${n6(m.eps ?? 1)}`, `  Electric Conductivity = ${n6(m.sigma ?? 0)}`, `  Relative Permeability = ${n6(m.mur ?? 1)}`);
    if (m.viscosity) L.push(`  Viscosity = ${n6(m.viscosity)}`);
    if (m.hyperelastic) L.push('  Neo-Hookean Material = True');
    L.push('End', '');
  });
  const list = [...equations];
  list.forEach((eq, i) => {
    L.push(`Solver ${i + 1}`, ...(SIF_SOLVERS[eq] ?? [`Equation = ${eq}`]).map((x) => `  ${x}`));
    if (eq === 'magnetodynamic' && frequency > 0) L.push(`  Angular Frequency = ${n6(2 * Math.PI * frequency)}`);
    L.push('  Linear System Solver = Iterative', '  Linear System Iterative Method = BiCGStab', '  Linear System Max Iterations = 5000', '  Linear System Convergence Tolerance = 1.0e-8', '  Linear System Preconditioning = ILU0', '  Steady State Convergence Tolerance = 1.0e-6', 'End', '');
  });
  const out = list.length + 1;
  L.push(`Solver ${out}`, '  Exec Solver = After Simulation', '  Equation = "ResultOutput"', '  Procedure = "ResultOutputSolve" "ResultOutputSolver"', '  Output File Name = case', '  Vtu Format = Logical True', '  Ascii Output = Logical True', 'End', '');
  L.push('Equation 1', `  Active Solvers(${list.length}) = ${list.map((_, i) => i + 1).join(' ')}`, 'End', '');
  initial.forEach((c, i) => { L.push(`Initial Condition ${i + 1}`, ...c.lines.map((x) => `  ${x}`), 'End', ''); });
  conditions.forEach((c, i) => {
    if (!c.boundaries?.length) return;
    L.push(`Boundary Condition ${i + 1}`, `  Target Boundaries(${c.boundaries.length}) = ${c.boundaries.join(' ')}`, `  Name = "${String(c.name ?? `BC ${i + 1}`).replace(/"/g, '')}"`, ...c.lines.map((x) => `  ${x}`), 'End', '');
  });
  return L.join('\n');
}

/** Deck kinds: the files a deck writes, the default arguments and the answer files to read back. */
export const DECK_KINDS = {
  inp: { input: 'job.inp', args: '-i job', answer: /\.frd$/i },
  bdf: { input: 'job.bdf', args: 'job.bdf', answer: /\.f06$/i },
  z88: { input: 'z88i1.txt', args: '-c -siccg', answer: /^z88o2\.txt$/i },
  sif: { input: 'case.sif', args: 'case.sif', answer: /\.vtu$/i },
};
