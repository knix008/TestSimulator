// FEM mesh exchange (no kernel, no DOM): the INP input deck, UNV (universal file), legacy VTK and XML VTU, read and
// written as text.
//
// Mesh data: { nodes: Float64Array (3 per node), cells: [{ type, conn: Int32Array }], groups: [{ name, kind: 'node' |
// 'element', ids: Int32Array }], pointData: { [name]: { components: 1 | 3 | 6, values: Float64Array } } }.
// Cell types: tet4, tet10, hex8, hex20, tri3, tri6, quad4, quad8, line2, line3. Node ids are 0-based; element ids
// count all cells in block order. Our node order: tet10 corners 0–3 then the mid-edge nodes (0,1) (1,2) (2,0) (0,3)
// (1,3) (2,3); hex8 the bottom quad 0–3 then the top 4–7 above it; hex20 those corners then the mid-edge nodes
// (0,1) (1,2) (2,3) (3,0) (4,5) (5,6) (6,7) (7,4) (0,4) (1,5) (2,6) (3,7); tri6 corners then (0,1) (1,2) (2,0); quad8
// corners then (0,1) (1,2) (2,3) (3,0); line3 the two ends then the middle. Each format's own order is converted on
// the way.
// Six-component data is a symmetric tensor in Voigt order xx yy zz xy yz zx.

export const CELL_NODES = { tet4: 4, tet10: 10, hex8: 8, hex20: 20, tri3: 3, tri6: 6, quad4: 4, quad8: 8, line2: 2, line3: 3 };

// ───────────────────────── helpers

const num = (x) => (Number.isFinite(x) ? String(x) : '0');
const clean = (s) => String(s ?? '').trim();
const safeName = (s) => clean(s).replace(/[^A-Za-z0-9_.\-]+/g, '_') || 'data';

function emptyMesh() { return { nodes: new Float64Array(0), cells: [], groups: [], pointData: {} }; }

/** Merges lists of cells of one type into blocks: [{ type, conn }]. */
function blocksOf(list) {
  const map = new Map();
  for (const { type, nodes } of list) { if (!map.has(type)) map.set(type, []); map.get(type).push(...nodes); }
  return [...map].map(([type, conn]) => ({ type, conn: Int32Array.from(conn) }));
}

/** Cells in block order: [{ type, nodes (array) }]. */
function cellList(mesh) {
  const out = [];
  for (const c of mesh.cells ?? []) {
    const k = CELL_NODES[c.type];
    for (let i = 0; i + k <= c.conn.length; i += k) out.push({ type: c.type, nodes: Array.from(c.conn.subarray ? c.conn.subarray(i, i + k) : c.conn.slice(i, i + k)) });
  }
  return out;
}

const nodeCount = (mesh) => Math.floor((mesh.nodes?.length ?? 0) / 3);

// ───────────────────────── INP input deck

const INP_TYPE = { tet4: 'C3D4', tet10: 'C3D10', hex8: 'C3D8', hex20: 'C3D20', tri3: 'S3', tri6: 'S6', quad4: 'S4', quad8: 'S8', line2: 'B31', line3: 'B32' };
const INP_READ = { C3D4: 'tet4', C3D10: 'tet10', C3D8: 'hex8', C3D8R: 'hex8', C3D8I: 'hex8', C3D20: 'hex20', C3D20R: 'hex20', S4: 'quad4', S4R: 'quad4', CPS4: 'quad4', CPE4: 'quad4', CAX4: 'quad4', S8: 'quad8', S8R: 'quad8', CPS8: 'quad8', CPE8: 'quad8', CAX8: 'quad8', S3: 'tri3', S3R: 'tri3', CPS3: 'tri3', CPE3: 'tri3', CAX3: 'tri3', S6: 'tri6', CPS6: 'tri6', CPE6: 'tri6', CAX6: 'tri6', STRI65: 'tri6', B31: 'line2', T3D2: 'line2', B32: 'line3', T3D3: 'line3' };
// line3: our [a, b, mid] ↔ deck [a, mid, b].
const INP_ORDER = { line3: [0, 2, 1] };

function permute(nodes, order) { return order ? order.map((i) => nodes[i]) : nodes; }
function inverse(order) { if (!order) return null; const inv = []; order.forEach((src, i) => { inv[src] = i; }); return inv; }

function idLines(ids, per = 16) {
  const out = [];
  for (let i = 0; i < ids.length; i += per) out.push(Array.from(ids.slice(i, i + per), (x) => x + 1).join(', ') + (i + per < ids.length ? ',' : ''));
  return out;
}

/** The INP input deck of a mesh. */
export function writeInp(mesh, { title = 'mesh' } = {}) {
  const L = ['*HEADING', clean(title) || 'mesh', '*NODE'];
  const nn = nodeCount(mesh);
  for (let i = 0; i < nn; i++) L.push(`${i + 1}, ${num(mesh.nodes[3 * i])}, ${num(mesh.nodes[3 * i + 1])}, ${num(mesh.nodes[3 * i + 2])}`);
  let id = 1;
  for (const c of mesh.cells ?? []) {
    const k = CELL_NODES[c.type];
    if (!k) continue;
    L.push(`*ELEMENT, TYPE=${INP_TYPE[c.type]}, ELSET=E${c.type.toUpperCase()}`);
    for (let i = 0; i + k <= c.conn.length; i += k) {
      const nodes = permute(Array.from(c.conn.slice(i, i + k)), INP_ORDER[c.type]).map((x) => x + 1);
      // At most 16 entries per line: continue on the next line after a trailing comma.
      const items = [id++, ...nodes];
      for (let j = 0; j < items.length; j += 16) L.push(items.slice(j, j + 16).join(', ') + (j + 16 < items.length ? ',' : ''));
    }
  }
  for (const g of mesh.groups ?? []) {
    L.push(g.kind === 'node' ? `*NSET, NSET=${safeName(g.name)}` : `*ELSET, ELSET=${safeName(g.name)}`);
    L.push(...idLines(g.ids));
  }
  return L.join('\n') + '\n';
}

/** Reads an INP input deck: nodes, elements of the known types, node and element sets. */
export function readInp(text) {
  const lines = String(text).split(/\r?\n/);
  const nodeIds = new Map(), coords = [], cells = [], elemIds = new Map(), groups = new Map();
  let mode = null, type = null, setName = null, generate = false, pending = null;
  const groupOf = (name, kind) => { const k = `${kind}:${name}`; if (!groups.has(k)) groups.set(k, { name, kind, ids: [] }); return groups.get(k); };
  const param = (head, key) => { const m = new RegExp(`(?:^|,)\\s*${key}\\s*=\\s*([^,]+)`, 'i').exec(head); return m ? m[1].trim() : null; };
  let elset = null;
  const flushElement = (vals) => {
    const k = CELL_NODES[type];
    const eid = vals[0], nodes = vals.slice(1, 1 + k).map((x) => nodeIds.get(x));
    if (nodes.some((x) => x == null)) throw new Error(`INP: element ${eid} uses an unknown node`);
    elemIds.set(eid, cells.length);
    cells.push({ type, nodes: permute(nodes, inverse(INP_ORDER[type])) });
    if (elset) groupOf(elset, 'element').ids.push(eid);
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('**')) continue;
    if (line.startsWith('*')) {
      if (pending) throw new Error('INP: an element line is not complete');
      const key = line.slice(1).split(',')[0].trim().toUpperCase();
      mode = null; type = null; setName = null; generate = /,\s*GENERATE/i.test(line); elset = null;
      if (key === 'NODE') mode = 'node';
      else if (key === 'ELEMENT') {
        const t = (param(line, 'TYPE') ?? '').toUpperCase();
        type = INP_READ[t] ?? null; mode = type ? 'element' : 'skip';
        elset = param(line, 'ELSET');
      } else if (key === 'NSET') { mode = 'nset'; setName = param(line, 'NSET'); }
      else if (key === 'ELSET') { mode = 'elset'; setName = param(line, 'ELSET'); }
      continue;
    }
    const vals = line.split(',').map((s) => s.trim()).filter((s) => s !== '');
    if (mode === 'node') {
      const id = Number(vals[0]);
      nodeIds.set(id, coords.length / 3);
      coords.push(Number(vals[1]) || 0, Number(vals[2]) || 0, Number(vals[3]) || 0);
    } else if (mode === 'element') {
      const ints = vals.map(Number);
      const all = pending ? [...pending, ...ints] : ints;
      const need = 1 + CELL_NODES[type];
      if (line.endsWith(',') || all.length < need) { pending = all; if (all.length < need) continue; }
      pending = null;
      flushElement(all);
    } else if (mode === 'nset' || mode === 'elset') {
      const g = groupOf(setName ?? 'set', mode === 'nset' ? 'node' : 'element');
      const ints = vals.map(Number).filter(Number.isFinite);
      if (generate && ints.length >= 2) { const step = ints[2] || 1; for (let x = ints[0]; x <= ints[1]; x += step) g.ids.push(x); }
      else g.ids.push(...ints);
    }
  }
  const out = emptyMesh();
  out.nodes = Float64Array.from(coords);
  out.cells = blocksOf(cells);
  // Element ids follow block order after the merge.
  const order = []; for (const b of out.cells) for (let i = 0; i < cells.length; i++) if (cells[i].type === b.type) order.push(i);
  const newIndex = new Int32Array(cells.length); order.forEach((old, i) => { newIndex[old] = i; });
  for (const g of groups.values()) {
    if (g.kind === 'node') out.groups.push({ name: g.name, kind: 'node', ids: Int32Array.from(g.ids.map((x) => nodeIds.get(x)).filter((x) => x != null)) });
    else out.groups.push({ name: g.name, kind: 'element', ids: Int32Array.from(g.ids.map((x) => elemIds.get(x)).filter((x) => x != null).map((i) => newIndex[i])) });
  }
  // The automatic per-type sets the writer adds are not groups of the model.
  out.groups = out.groups.filter((g) => !(g.kind === 'element' && /^E(TET4|TET10|TRI3|TRI6|LINE2|LINE3)$/.test(g.name)));
  return out;
}

// ───────────────────────── UNV (universal file)

const UNV_FE = { tet4: 111, tet10: 118, hex8: 115, hex20: 116, tri3: 91, tri6: 92, quad4: 94, quad8: 95, line2: 21, line3: 24 };
const UNV_READ = { 111: 'tet4', 118: 'tet10', 115: 'hex8', 116: 'hex20', 94: 'quad4', 44: 'quad4', 84: 'quad4', 64: 'quad4', 95: 'quad8', 45: 'quad8', 85: 'quad8', 65: 'quad8', 91: 'tri3', 41: 'tri3', 81: 'tri3', 61: 'tri3', 92: 'tri6', 42: 'tri6', 82: 'tri6', 62: 'tri6', 21: 'line2', 11: 'line2', 22: 'line3', 24: 'line3' };
// Our node of each position of the file's list.
const UNV_ORDER = { tet10: [0, 4, 1, 5, 2, 6, 7, 8, 9, 3], hex20: [0, 8, 1, 9, 2, 10, 3, 11, 16, 17, 18, 19, 4, 12, 5, 13, 6, 14, 7, 15], tri6: [0, 3, 1, 4, 2, 5], quad8: [0, 4, 1, 5, 2, 6, 3, 7], line3: [0, 2, 1] };
const I10 = (...v) => v.map((x) => String(x).padStart(10)).join('');
const D25 = (x) => (Number.isFinite(x) ? x : 0).toExponential(16).replace('e', 'E').padStart(25);
const E13 = (x) => (Number.isFinite(x) ? x : 0).toExponential(5).replace('e', 'E').padStart(13);
const UNV_CHAR = { 1: 1, 3: 2, 6: 4 };

/** The universal file of a mesh (nodes 2411, elements 2412, groups 2467, nodal data 2414). */
export function writeUnv(mesh) {
  const L = [];
  const nn = nodeCount(mesh);
  L.push('    -1', '  2411');
  for (let i = 0; i < nn; i++) { L.push(I10(i + 1, 1, 1, 11)); L.push(D25(mesh.nodes[3 * i]) + D25(mesh.nodes[3 * i + 1]) + D25(mesh.nodes[3 * i + 2])); }
  L.push('    -1', '    -1', '  2412');
  let id = 1;
  for (const { type, nodes } of cellList(mesh)) {
    const list = permute(nodes, UNV_ORDER[type]).map((x) => x + 1);
    L.push(I10(id++, UNV_FE[type], 1, 1, 7, list.length));
    if (type === 'line2' || type === 'line3') L.push(I10(0, 0, 0));
    for (let j = 0; j < list.length; j += 8) L.push(I10(...list.slice(j, j + 8)));
  }
  L.push('    -1');
  if (mesh.groups?.length) {
    L.push('    -1', '  2467');
    mesh.groups.forEach((g, gi) => {
      L.push(I10(gi + 1, 0, 0, 0, 0, 0, 0, g.ids.length));
      L.push(clean(g.name) || `group${gi + 1}`);
      const code = g.kind === 'node' ? 7 : 8;
      const ents = Array.from(g.ids, (x) => [code, x + 1, 0, 0]);
      for (let j = 0; j < ents.length; j += 2) L.push(I10(...ents.slice(j, j + 2).flat()));
    });
    L.push('    -1');
  }
  let ds = 1;
  for (const [name, f] of Object.entries(mesh.pointData ?? {})) {
    const nc = f.components;
    L.push('    -1', '  2414', I10(ds++), clean(name), I10(1), 'NONE', 'NONE', 'NONE', 'NONE', 'NONE');
    L.push(I10(1, 1, UNV_CHAR[nc] ?? 1, 0, 4, nc));
    L.push(I10(1, 0, 1, 0, 0, 0, 0, 0), I10(0, 0));
    L.push(E13(0) + E13(0) + E13(0) + E13(0) + E13(0) + E13(0), E13(0) + E13(0) + E13(0) + E13(0) + E13(0) + E13(0));
    for (let i = 0; i < nn; i++) {
      L.push(I10(i + 1));
      const v = Array.from(f.values.slice(nc * i, nc * i + nc));
      for (let j = 0; j < v.length; j += 6) L.push(v.slice(j, j + 6).map(D25).join(''));
    }
    L.push('    -1');
  }
  return L.join('\n') + '\n';
}

/** Reads a universal file: datasets 2411 (or 15), 2412, 2467 (or 2477) and 2414 nodal data. */
export function readUnv(text) {
  const lines = String(text).split(/\r?\n/);
  const nodeIds = new Map(), coords = [], cells = [], elemIds = new Map(), groups = [], data = {};
  const ints = (s) => s.trim().split(/\s+/).filter(Boolean).map(Number);
  const floats = (s) => s.trim().replace(/[dD]/g, 'E').split(/\s+/).filter(Boolean).map(Number);
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() !== '-1') { i++; continue; }
    const id = Number(lines[i + 1]?.trim());
    i += 2;
    const block = [];
    while (i < lines.length && lines[i].trim() !== '-1') block.push(lines[i++]);
    i++;
    if (id === 2411) {
      for (let k = 0; k + 1 < block.length; k += 2) { const [label] = ints(block[k]); const x = floats(block[k + 1]); nodeIds.set(label, coords.length / 3); coords.push(x[0] || 0, x[1] || 0, x[2] || 0); }
    } else if (id === 15) {
      for (const b of block) { const v = floats(b); nodeIds.set(v[0], coords.length / 3); coords.push(v[4] || 0, v[5] || 0, v[6] || 0); }
    } else if (id === 2412) {
      let k = 0;
      while (k < block.length) {
        const h = ints(block[k++]);
        if (h.length < 6) continue;
        const [label, fe, , , , count] = h;
        const type = UNV_READ[fe];
        if (fe < 25 && fe >= 11 && fe !== 41 && fe !== 42) k++; // beam orientation record
        const list = [];
        while (list.length < count && k < block.length) list.push(...ints(block[k++]));
        if (!type || list.length !== CELL_NODES[type]) continue;
        const nodes = list.map((x) => nodeIds.get(x));
        if (nodes.some((x) => x == null)) throw new Error(`UNV: element ${label} uses an unknown node`);
        elemIds.set(label, cells.length);
        cells.push({ type, nodes: permute(nodes, inverse(UNV_ORDER[type])) });
      }
    } else if (id === 2467 || id === 2477 || id === 2435 || id === 2452) {
      let k = 0;
      while (k + 1 < block.length) {
        const h = ints(block[k++]);
        const count = h[7] ?? 0;
        const name = block[k++].trim();
        const ents = [];
        while (ents.length < 4 * count && k < block.length) ents.push(...ints(block[k++]));
        const nodes = [], elems = [];
        for (let e = 0; e + 3 < ents.length; e += 4) { if (ents[e] === 7) nodes.push(ents[e + 1]); else if (ents[e] === 8) elems.push(ents[e + 1]); }
        if (nodes.length) groups.push({ name, kind: 'node', raw: nodes });
        if (elems.length) groups.push({ name, kind: 'element', raw: elems });
      }
    } else if (id === 2414) {
      const name = block[1]?.trim() || `data${Object.keys(data).length + 1}`;
      const loc = ints(block[2] ?? '0')[0];
      if (loc !== 1) continue;
      const rec9 = ints(block[8] ?? '');
      const nc = rec9[5] || 1;
      const vals = new Map();
      let k = 13;
      const rows = Math.ceil(nc / 6);
      while (k < block.length) {
        const [label] = ints(block[k++]);
        const v = [];
        for (let r = 0; r < rows && k < block.length; r++) v.push(...floats(block[k++]));
        vals.set(label, v.slice(0, nc));
      }
      data[name] = { nc, vals };
    }
  }
  const out = emptyMesh();
  out.nodes = Float64Array.from(coords);
  out.cells = blocksOf(cells);
  const order = []; for (const b of out.cells) for (let c = 0; c < cells.length; c++) if (cells[c].type === b.type) order.push(c);
  const newIndex = new Int32Array(cells.length); order.forEach((old, j) => { newIndex[old] = j; });
  for (const g of groups) {
    const ids = g.kind === 'node' ? g.raw.map((x) => nodeIds.get(x)) : g.raw.map((x) => elemIds.get(x)).map((x) => (x == null ? null : newIndex[x]));
    out.groups.push({ name: g.name, kind: g.kind, ids: Int32Array.from(ids.filter((x) => x != null)) });
  }
  const nn = coords.length / 3;
  for (const [name, { nc, vals }] of Object.entries(data)) {
    const values = new Float64Array(nc * nn);
    for (const [label, v] of vals) { const n = nodeIds.get(label); if (n != null) for (let c = 0; c < nc; c++) values[nc * n + c] = v[c] ?? 0; }
    out.pointData[name] = { components: nc, values };
  }
  return out;
}

// ───────────────────────── legacy VTK

const VTK_TYPE = { tet4: 10, tet10: 24, hex8: 12, hex20: 25, tri3: 5, tri6: 22, quad4: 9, quad8: 23, line2: 3, line3: 21 };
const VTK_READ = { 10: 'tet4', 24: 'tet10', 12: 'hex8', 25: 'hex20', 5: 'tri3', 22: 'tri6', 9: 'quad4', 23: 'quad8', 3: 'line2', 21: 'line3' };
// Voigt (xx yy zz xy yz zx) ↔ a full 3×3 row-major tensor.
const FULL_OF_VOIGT = [0, 3, 5, 3, 1, 4, 5, 4, 2];

function rows(values, per) { const out = []; for (let i = 0; i < values.length; i += per) out.push(Array.from(values.slice(i, i + per), num).join(' ')); return out; }

/** Legacy ASCII VTK (unstructured grid) of a mesh and its point data. */
export function writeVtk(mesh, { title = 'mesh' } = {}) {
  const nn = nodeCount(mesh);
  const cells = cellList(mesh);
  const L = ['# vtk DataFile Version 3.0', (clean(title) || 'mesh').replace(/\n/g, ' ').slice(0, 255), 'ASCII', 'DATASET UNSTRUCTURED_GRID', `POINTS ${nn} double`];
  L.push(...rows(mesh.nodes, 3));
  const size = cells.reduce((s, c) => s + 1 + c.nodes.length, 0);
  L.push(`CELLS ${cells.length} ${size}`);
  for (const c of cells) L.push(`${c.nodes.length} ${c.nodes.join(' ')}`);
  L.push(`CELL_TYPES ${cells.length}`);
  for (const c of cells) L.push(String(VTK_TYPE[c.type]));
  const fields = Object.entries(mesh.pointData ?? {});
  if (fields.length) {
    L.push(`POINT_DATA ${nn}`);
    for (const [name, f] of fields) {
      const n = safeName(name);
      if (f.components === 1) { L.push(`SCALARS ${n} double 1`, 'LOOKUP_TABLE default', ...rows(f.values, 1)); }
      else if (f.components === 3) { L.push(`VECTORS ${n} double`, ...rows(f.values, 3)); }
      else if (f.components === 6) {
        L.push(`TENSORS ${n} double`);
        for (let i = 0; i < nn; i++) { const v = FULL_OF_VOIGT.map((k) => num(f.values[6 * i + k])); L.push(`${v[0]} ${v[1]} ${v[2]}`, `${v[3]} ${v[4]} ${v[5]}`, `${v[6]} ${v[7]} ${v[8]}`); }
      } else {
        L.push(`FIELD FieldData 1`, `${n} ${f.components} ${nn} double`, ...rows(f.values, f.components));
      }
    }
  }
  return L.join('\n') + '\n';
}

/** Reads a legacy ASCII VTK unstructured grid (points, cells, point data: scalars, vectors, tensors, fields). */
export function readVtk(text) {
  const lines = String(text).split(/\r?\n/);
  if (!/^#\s*vtk DataFile/i.test(lines[0] ?? '')) throw new Error('VTK: not a legacy VTK file');
  if (!/ASCII/i.test(lines[2] ?? '')) throw new Error('VTK: only ASCII files are read');
  const tok = lines.slice(3).join('\n').split(/\s+/).filter(Boolean);
  let p = 0;
  const next = () => tok[p++];
  const take = (n) => { const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = Number(tok[p++]); return out; };
  const out = emptyMesh();
  let rawCells = null, types = null, nn = 0, section = 'point';
  while (p < tok.length) {
    const key = next().toUpperCase();
    if (key === 'DATASET') { const kind = next().toUpperCase(); if (kind !== 'UNSTRUCTURED_GRID') throw new Error(`VTK: ${kind} is not read`); }
    else if (key === 'POINTS') { nn = Number(next()); next(); out.nodes = take(3 * nn); }
    else if (key === 'CELLS') { const n = Number(next()); const size = Number(next()); rawCells = { n, data: take(size) }; }
    else if (key === 'CELL_TYPES') { const n = Number(next()); types = take(n); }
    else if (key === 'POINT_DATA') { next(); section = 'point'; }
    else if (key === 'CELL_DATA') { next(); section = 'cell'; }
    else if (key === 'SCALARS') {
      const name = next(); next();
      let nc = 1;
      if (tok[p] && /^\d+$/.test(tok[p])) nc = Number(next());
      if ((tok[p] ?? '').toUpperCase() === 'LOOKUP_TABLE') { p += 2; }
      const count = section === 'point' ? nn : rawCells?.n ?? 0;
      const v = take(nc * count);
      if (section === 'point') out.pointData[name] = { components: nc, values: v };
    } else if (key === 'VECTORS' || key === 'NORMALS') {
      const name = next(); next();
      const count = section === 'point' ? nn : rawCells?.n ?? 0;
      const v = take(3 * count);
      if (section === 'point') out.pointData[name] = { components: 3, values: v };
    } else if (key === 'TENSORS') {
      const name = next(); next();
      const count = section === 'point' ? nn : rawCells?.n ?? 0;
      const full = take(9 * count);
      if (section === 'point') {
        const v = new Float64Array(6 * count);
        for (let i = 0; i < count; i++) { const o = 9 * i; v[6 * i] = full[o]; v[6 * i + 1] = full[o + 4]; v[6 * i + 2] = full[o + 8]; v[6 * i + 3] = full[o + 1]; v[6 * i + 4] = full[o + 5]; v[6 * i + 5] = full[o + 2]; }
        out.pointData[name] = { components: 6, values: v };
      }
    } else if (key === 'FIELD') {
      next(); const arrays = Number(next());
      for (let a = 0; a < arrays; a++) {
        const name = next(); const nc = Number(next()); const nt = Number(next()); next();
        const v = take(nc * nt);
        if (section === 'point' && nt === nn) out.pointData[name] = { components: nc, values: v };
      }
    } else if (key === 'LOOKUP_TABLE') { const n = Number(tok[p + 1]); p += 2; take(4 * n); }
  }
  if (rawCells && types) {
    const list = [];
    let q = 0;
    for (let c = 0; c < rawCells.n; c++) {
      const k = rawCells.data[q++];
      const nodes = Array.from(rawCells.data.subarray(q, q + k)); q += k;
      const type = VTK_READ[types[c]];
      if (type && nodes.length === CELL_NODES[type]) list.push({ type, nodes });
    }
    out.cells = blocksOf(list);
  }
  return out;
}

// ───────────────────────── XML VTU

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** XML VTU (unstructured grid, ASCII data arrays) of a mesh and its point data. */
export function writeVtu(mesh) {
  const nn = nodeCount(mesh);
  const cells = cellList(mesh);
  const conn = [], offsets = [], types = [];
  let off = 0;
  for (const c of cells) { conn.push(...c.nodes); off += c.nodes.length; offsets.push(off); types.push(VTK_TYPE[c.type]); }
  const arr = (attrs, values, per = 12) => `        <DataArray ${attrs} format="ascii">\n${rows(values, per).map((r) => `          ${r}`).join('\n')}\n        </DataArray>`;
  const L = ['<?xml version="1.0"?>', '<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian">', '  <UnstructuredGrid>', `    <Piece NumberOfPoints="${nn}" NumberOfCells="${cells.length}">`];
  const fields = Object.entries(mesh.pointData ?? {});
  if (fields.length) {
    L.push('      <PointData>');
    for (const [name, f] of fields) L.push(arr(`type="Float64" Name="${xmlEsc(name)}" NumberOfComponents="${f.components}"`, f.values, Math.max(3, f.components)));
    L.push('      </PointData>');
  }
  L.push('      <Points>', arr('type="Float64" NumberOfComponents="3"', mesh.nodes, 3), '      </Points>');
  L.push('      <Cells>', arr('type="Int32" Name="connectivity"', conn), arr('type="Int32" Name="offsets"', offsets), arr('type="UInt8" Name="types"', types), '      </Cells>');
  L.push('    </Piece>', '  </UnstructuredGrid>', '</VTKFile>');
  return L.join('\n') + '\n';
}

/** Reads an XML VTU file with ASCII data arrays. */
export function readVtu(text) {
  const s = String(text);
  if (!/<VTKFile[^>]*type="UnstructuredGrid"/.test(s)) throw new Error('VTU: not an unstructured grid file');
  const section = (tag) => { const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(s); return m ? m[1] : ''; };
  const arrays = (body) => {
    const out = [];
    for (const m of body.matchAll(/<DataArray\b([^>]*)>([\s\S]*?)<\/DataArray>/g)) {
      const attrs = {};
      for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = xmlUnesc(a[2]);
      if (attrs.format && attrs.format !== 'ascii') throw new Error('VTU: only ascii data arrays are read');
      out.push({ attrs, values: Float64Array.from(m[2].trim().split(/\s+/).filter(Boolean).map(Number)) });
    }
    return out;
  };
  const out = emptyMesh();
  const pts = arrays(section('Points'))[0];
  out.nodes = pts ? pts.values : new Float64Array(0);
  const nn = out.nodes.length / 3;
  const cellArrays = arrays(section('Cells'));
  const by = (n) => cellArrays.find((a) => a.attrs.Name === n)?.values ?? new Float64Array(0);
  const conn = by('connectivity'), offsets = by('offsets'), types = by('types');
  const list = [];
  let start = 0;
  for (let c = 0; c < offsets.length; c++) {
    const end = offsets[c], type = VTK_READ[types[c]];
    const nodes = Array.from(conn.subarray(start, end)); start = end;
    if (type && nodes.length === CELL_NODES[type]) list.push({ type, nodes });
  }
  out.cells = blocksOf(list);
  for (const a of arrays(section('PointData'))) {
    const nc = Number(a.attrs.NumberOfComponents) || 1;
    if (a.values.length === nc * nn) out.pointData[a.attrs.Name ?? `data${Object.keys(out.pointData).length + 1}`] = { components: nc, values: a.values };
  }
  return out;
}

// ───────────────────────── the format table

export const meshFormats = [
  { id: 'inp', ext: 'inp', write: writeInp, read: readInp },
  { id: 'unv', ext: 'unv', write: writeUnv, read: readUnv },
  { id: 'vtk', ext: 'vtk', write: writeVtk, read: readVtk },
  { id: 'vtu', ext: 'vtu', write: writeVtu, read: readVtu },
];

/** The format of a file name by its extension (or null). */
export function meshFormatOf(name) {
  const ext = String(name ?? '').toLowerCase().split('.').pop();
  return meshFormats.find((f) => f.ext === ext) ?? null;
}
