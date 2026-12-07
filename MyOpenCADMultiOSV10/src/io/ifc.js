// IFC (ISO 10303-21 STEP physical files, schemas IFC2X3 and IFC4): a writer and a reader for the BIM subset of
// the arch workbench — walls (with their axis), slabs, doors, windows and their openings, spaces, storeys,
// building and site; every other element goes out as a faceted boundary (IfcFacetedBrep).
//
// Walls, slabs, coverings and spaces are written as IfcExtrudedAreaSolid of their plan outline (a polyline
// profile, with voids for a closed wall ring); a wall also has its 'Axis' curve, so that reading it back gives
// an editable wall again (axis, width, alignment). Openings are IfcOpeningElement boxes tied to the wall by
// IfcRelVoidsElement and to their door / window by IfcRelFillsElement. Rebar goes out as IfcReinforcingBar, each
// bar an IfcSweptDiskSolid along its centre line, and comes back as rebar along those lines.
import { defineFormat, asText, stemOf } from './formats.js';
import { codeError } from '../core/document.js';
import { typeOf } from '../core/types.js';
import { brepText, polyhedron, polygonFace, prism } from '../core/geom.js';
import { placementFromFrame, frameOf, normalizePlacement, inverse, applyPoint, isIdentity, vnorm, vsub, vdot, vcross, vlen, vscale, vadd } from '../core/placement.js';
import { resultMesh, shapeToMesh, defaultDeflection } from '../wb/mesh-kit.js';
import { NON_ELEMENT_TYPES, GROUP_TYPES } from '../wb/arch-types.js';
import { barPieces, sweepBar } from '../wb/arch-geom.js';

export const IFC_SCHEMAS = ['IFC2X3', 'IFC4'];
/**
 * More entities written by other modules after the elements and their property sets (classifications, materials,
 * quantities): each hook gets { w, doc, productIds, guid, oh, ifc4, list, ENUM, stepString, stepReal }.
 */
export const IFC_EXPORT_HOOKS = [];

// ───────────────────────── values

const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** Whether a text is an IFC GlobalId (22 characters of the IFC base-64 alphabet, the first 0–3). */
export const isIfcGuid = (s) => typeof s === 'string' && /^[0-3][0-9A-Za-z_$]{21}$/.test(s);

/** A 22-character IFC GlobalId (the 128-bit compressed form) made from a text, the same text giving the same id. */
export function ifcGuid(seed) {
  let h1 = 0x9e3779b9; let h2 = 0x243f6a88; let h3 = 0xb7e15162; let h4 = 0x85a308d3;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); h3 = Math.imul(h3 ^ (c + i), 2246822507); h4 = Math.imul(h4 ^ (c * 31 + i), 3266489909);
    h1 ^= h4 >>> 13; h2 ^= h1 >>> 15; h3 ^= h2 >>> 11; h4 ^= h3 >>> 16;
  }
  const bytes = [];
  for (const h of [h1, h2, h3, h4]) for (let k = 3; k >= 0; k--) bytes.push((h >>> (8 * k)) & 255);
  // 128 bits as 2 + 21 × 6 bits.
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = GUID_CHARS[parseInt(bits.slice(0, 2), 2)];
  for (let i = 2; i < 128; i += 6) out += GUID_CHARS[parseInt(bits.slice(i, i + 6), 2)];
  return out;
}

/** A STEP string literal (apostrophes doubled, non-ASCII as \X2\ hex \X0\). */
export function stepString(text) {
  let out = '';
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 39) out += "''";
    else if (c === 92) out += '\\\\';
    else if (c >= 32 && c < 127) out += s[i];
    else {
      let hex = '';
      while (i < s.length && (s.charCodeAt(i) < 32 || s.charCodeAt(i) >= 127)) { hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'); i++; }
      i--;
      out += `\\X2\\${hex}\\X0\\`;
    }
  }
  return `'${out}'`;
}

/** A STEP REAL (always with a decimal point). */
export function stepReal(v) {
  let n = Number(v) || 0;
  if (Math.abs(n) < 1e-12) return '0.';
  n = Math.round(n * 1e9) / 1e9;
  let s = String(n);
  if (/e/i.test(s)) { const [m, e] = s.split(/e/i); s = `${m.includes('.') ? m : `${m}.`}E${e}`; }
  else if (!s.includes('.')) s += '.';
  return s;
}

const list = (items) => `(${items.join(',')})`;
const ENUM = (e) => `.${e}.`;

// ───────────────────────── writer

class StepWriter {
  constructor() { this.lines = []; this.points = new Map(); this.dirs = new Map(); }
  add(type, args) { this.lines.push(`#${this.lines.length + 1}=${type}(${args.join(',')});`); return `#${this.lines.length}`; }
  point(p) {
    const coords = p.map((v) => stepReal(v));
    const key = coords.join(',');
    if (!this.points.has(key)) this.points.set(key, this.add('IFCCARTESIANPOINT', [list(coords)]));
    return this.points.get(key);
  }
  dir(d) {
    const coords = d.map((v) => stepReal(Math.round(v * 1e9) / 1e9));
    const key = coords.join(',');
    if (!this.dirs.has(key)) this.dirs.set(key, this.add('IFCDIRECTION', [list(coords)]));
    return this.dirs.get(key);
  }
  axis3(origin = [0, 0, 0], z = null, x = null) { return this.add('IFCAXIS2PLACEMENT3D', [this.point(origin), z ? this.dir(z) : '$', x ? this.dir(x) : '$']); }
}

/** The members of groups, recursively (a group in the list brings its members). */
function expand(doc, names) {
  const out = new Set();
  const visit = (n) => { if (out.has(n)) return; const o = doc.get(n); if (!o) return; out.add(n); for (const c of doc.childrenOf(o)) if (GROUP_TYPES.has(o.type)) visit(c); };
  for (const n of names) visit(n);
  return [...out];
}

const flat = (pts) => pts.every((p) => Math.abs(p[2] - pts[0][2]) < 1e-6);

/**
 * The IFC file of objects of a document (all of them when `names` is empty). options: { schema: 'IFC4' |
 * 'IFC2X3', author, organization }. Returns the text.
 */
/** IfcProperties text → Map(pset name → [[property, value]]): "Pset_WallCommon.FireRating=60" or "Colour=Red" (Pset_MyOpenCAD). */
export function ifcPropertySets(text) {
  const out = new Map();
  for (const line of String(text ?? '').split(/\r?\n|;/)) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim(); const value = line.slice(eq + 1).trim();
    const dot = key.lastIndexOf('.');
    const pset = dot > 0 ? key.slice(0, dot) : 'Pset_MyOpenCAD'; const prop = dot > 0 ? key.slice(dot + 1) : key;
    if (!prop) continue;
    if (!out.has(pset)) out.set(pset, []);
    out.get(pset).push([prop, value]);
  }
  return out;
}

export function writeIfc(doc, names = [], { schema = 'IFC4', author = '', organization = '', timestamp = null } = {}) {
  const ifc4 = schema !== 'IFC2X3';
  const all = names?.length ? expand(doc, names) : doc.list().map((o) => o.name);
  const w = new StepWriter();
  const uid = doc.meta?.uid ?? doc.name;
  const guid = (k) => stepString(ifcGuid(`${uid}/${k}`));
  const now = Math.floor((timestamp ?? Date.now()) / 1000);
  // Who and what made it.
  const person = w.add('IFCPERSON', ['$', stepString(author || 'User'), '$', '$', '$', '$', '$', '$']);
  const org = w.add('IFCORGANIZATION', ['$', stepString(organization || 'MyOpenCAD'), '$', '$', '$']);
  const po = w.add('IFCPERSONANDORGANIZATION', [person, org, '$']);
  const app = w.add('IFCAPPLICATION', [org, stepString('1.0'), stepString('MyOpenCAD'), stepString('MyOpenCAD')]);
  const oh = w.add('IFCOWNERHISTORY', [po, app, '$', ENUM('ADDED'), '$', '$', '$', String(now)]);
  // Units: millimetres, square and cubic metres, radians.
  const units = [
    w.add('IFCSIUNIT', ['*', ENUM('LENGTHUNIT'), ENUM('MILLI'), ENUM('METRE')]),
    w.add('IFCSIUNIT', ['*', ENUM('AREAUNIT'), '$', ENUM('SQUARE_METRE')]),
    w.add('IFCSIUNIT', ['*', ENUM('VOLUMEUNIT'), '$', ENUM('CUBIC_METRE')]),
    w.add('IFCSIUNIT', ['*', ENUM('PLANEANGLEUNIT'), '$', ENUM('RADIAN')]),
  ];
  const unitAssignment = w.add('IFCUNITASSIGNMENT', [list(units)]);
  const worldAxis = w.axis3([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  const ctx = w.add('IFCGEOMETRICREPRESENTATIONCONTEXT', ['$', stepString('Model'), '3', stepReal(1e-5), worldAxis, '$']);
  const project = w.add('IFCPROJECT', [guid('project'), oh, stepString(doc.label ?? doc.name), '$', '$', '$', '$', list([ctx]), unitAssignment]);
  const placement = (pl = null) => {
    if (!pl || isIdentity(pl)) return w.add('IFCLOCALPLACEMENT', ['$', w.axis3([0, 0, 0])]);
    const f = frameOf(normalizePlacement(pl));
    return w.add('IFCLOCALPLACEMENT', ['$', w.axis3(f.origin, f.normal, f.xDir)]);
  };
  const shapeRep = (reps) => w.add('IFCPRODUCTDEFINITIONSHAPE', ['$', '$', list(reps)]);
  const bodyRep = (items, kind) => w.add('IFCSHAPEREPRESENTATION', [ctx, stepString('Body'), stepString(kind), list(items)]);
  const polyline = (pts, dim = 2) => w.add('IFCPOLYLINE', [list([...pts, pts[0]].map((p) => w.point(p.slice(0, dim))))]);
  const openPolyline = (pts) => w.add('IFCPOLYLINE', [list(pts.map((p) => w.point(p.slice(0, 2))))]);
  /** An extruded plan outline: profile in XY at z0, extruded up (dir 1) or down (-1) by depth. */
  const extrusion = ({ outer, holes = [], z0, depth, dir }) => {
    const outerCurve = polyline(outer);
    const profile = holes?.length
      ? w.add('IFCARBITRARYPROFILEDEFWITHVOIDS', [ENUM('AREA'), '$', outerCurve, list(holes.map((h) => polyline(h)))])
      : w.add('IFCARBITRARYCLOSEDPROFILEDEF', [ENUM('AREA'), '$', outerCurve]);
    return w.add('IFCEXTRUDEDAREASOLID', [profile, w.axis3([0, 0, z0]), w.dir([0, 0, dir < 0 ? -1 : 1]), stepReal(depth)]);
  };
  /** Faceted boundaries of a result, one per solid (world points moved into the local frame of `pl`). */
  const breps = (result, pl = null) => {
    let meshes = [];
    let solids = [];
    try { solids = result.shape?.solids ?? []; } catch { solids = []; }
    if (solids.length > 1) meshes = solids.map((s) => shapeToMesh(s, defaultDeflection(s)));
    else { const m = resultMesh(result); if (m) meshes = [m]; }
    const inv = pl && !isIdentity(pl) ? inverse(pl) : null;
    const out = [];
    for (const mesh of meshes) {
      const V = mesh.vertices; const T = mesh.triangles;
      const pt = (i) => { const p = [V[3 * i], V[3 * i + 1], V[3 * i + 2]]; return w.point(inv ? applyPoint(inv, p) : p); };
      const faces = [];
      for (let t = 0; t < T.length; t += 3) {
        if (T[t] === T[t + 1] || T[t + 1] === T[t + 2] || T[t] === T[t + 2]) continue;
        const loop = w.add('IFCPOLYLOOP', [list([pt(T[t]), pt(T[t + 1]), pt(T[t + 2])])]);
        faces.push(w.add('IFCFACE', [list([w.add('IFCFACEOUTERBOUND', [loop, '.T.'])])]));
      }
      if (faces.length) out.push(w.add('IFCFACETEDBREP', [w.add('IFCCLOSEDSHELL', [list(faces)])]));
    }
    return out;
  };
  const brepRep = (result, pl = null) => { const b = breps(result, pl); return b.length ? shapeRep([bodyRep(b, 'Brep')]) : '$'; };

  // ── the spatial structure: one site, one building, the levels (a default one when there are none).
  const objs = all.map((n) => doc.get(n)).filter(Boolean);
  const site = doc.ofType('arch.site')[0]; const building = doc.ofType('arch.building')[0];
  const levels = doc.ofType('arch.level', 'arch.buildingPart').filter((l) => !names?.length || all.includes(l.name));
  const siteId = w.add('IFCSITE', [guid('site'), oh, stepString(site?.label ?? 'Site'), '$', '$', placement(), '$', '$', ENUM('ELEMENT'), '$', '$', '$', '$', '$']);
  const buildingId = w.add('IFCBUILDING', [guid('building'), oh, stepString(building?.label ?? 'Building'), '$', '$', placement(), '$', '$', ENUM('ELEMENT'), '$', '$', '$']);
  const storeys = (levels.length ? levels : [null]).map((l) => ({
    obj: l,
    id: w.add('IFCBUILDINGSTOREY', [guid(`storey/${l?.name ?? 'default'}`), oh, stepString(l?.label ?? 'Level 0'), '$', '$', placement(l ? { base: [0, 0, l.props.Elevation], axis: [0, 0, 1], angle: 0 } : null), '$', '$', ENUM('ELEMENT'), stepReal(l?.props.Elevation ?? 0)]),
    elements: [], spaces: [],
  }));
  const storeyOf = (name) => {
    for (const s of storeys) if (s.obj && expand(doc, [s.obj.name]).includes(name)) return s;
    return storeys[0];
  };

  // ── the elements.
  const productIds = new Map();
  const tail = ifc4 ? ['$'] : [];
  let count = 0;
  // IFC attributes edited on the element (an IFC document: Convert document to IFC) win over the generated ones.
  const gidOf = (o, key) => (isIfcGuid(o.props?.IfcGlobalId) ? stepString(o.props.IfcGlobalId) : guid(key));
  const otypeOf = (o, d = '$') => (o.props?.IfcObjectType ? stepString(o.props.IfcObjectType) : d);
  const tagOf = (o) => stepString(o.props?.IfcTag || o.name);
  const pre = (o, d) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(o.props?.IfcPredefinedType ?? '')) ? ENUM(String(o.props.IfcPredefinedType).toUpperCase()) : d);
  const elementArgs = (o, cls, pl, rep, extra = []) => [gidOf(o, `${cls}/${o.name}`), oh, stepString(o.label), o.props?.Description ? stepString(o.props.Description) : '$', otypeOf(o), placement(pl), rep, tagOf(o), ...extra];
  for (const o of objs) {
    if (NON_ELEMENT_TYPES.has(o.type) || typeOf(o.type)?.kind === 'group') continue;
    const r = doc.results.get(o.name);
    if (!r || r.error || !(r.shape || r.mesh)) continue;
    const isArch = o.type.startsWith('arch.');
    if (!isArch) {
      // Other workbenches' solids that are shown go out as proxies.
      if (o.view?.Visibility === false) continue;
      let solids = 0;
      try { solids = r.shape?.solids?.length ?? (r.mesh ? 1 : 0); } catch { solids = 0; }
      if (!solids) continue;
    }
    let note = r.ifc ?? { cls: 'IfcBuildingElementProxy' };
    // An IFC class typed on the element (other than the one of its kind), or the BREP flag: written as a faceted boundary.
    const override = o.type !== 'arch.element' && o.props?.IfcClass ? String(o.props.IfcClass) : null;
    if ((override && override !== note.cls) || o.props?.IfcBrep) note = { cls: override || note.cls };
    let id;
    if (note.cls === 'IfcWall' && note.outlines?.length === 1 && note.axes?.length === 1 && flat(note.outlines[0].outer)) {
      const ol = note.outlines[0];
      const z0 = ol.outer[0][2];
      const body = bodyRep([extrusion({ outer: ol.outer, holes: ol.inner ? [ol.inner] : [], z0, depth: note.height, dir: 1 })], 'SweptSolid');
      const ax = note.axes[0];
      const axisRep = w.add('IFCSHAPEREPRESENTATION', [ctx, stepString('Axis'), stepString('Curve2D'), list([ax.closed ? polyline(ax.points) : openPolyline(ax.points)])]);
      id = w.add(ifc4 ? 'IFCWALL' : 'IFCWALLSTANDARDCASE', elementArgs(o, 'wall', null, shapeRep([axisRep, body]), ifc4 ? [pre(o, ENUM('STANDARD'))] : []));
    } else if (['IfcSlab', 'IfcSpace', 'IfcCovering', 'IfcPlate'].includes(note.cls) && note.outer && flat(note.outer)) {
      const body = shapeRep([bodyRep([extrusion(note)], 'SweptSolid')]);
      if (note.cls === 'IfcSpace') {
        const args = [gidOf(o, `space/${o.name}`), oh, stepString(o.label), o.props?.Description ? stepString(o.props.Description) : '$', otypeOf(o), placement(), body, stepString(o.props.Usage || o.label), ENUM('ELEMENT'), ifc4 ? pre(o, ENUM('SPACE')) : ENUM('INTERNAL'), '$'];
        id = w.add('IFCSPACE', args);
        storeyOf(o.name).spaces.push(id);
        productIds.set(o.name, id); count++;
        continue;
      }
      if (note.cls === 'IfcSlab') id = w.add('IFCSLAB', elementArgs(o, 'slab', null, body, [pre(o, ENUM('FLOOR'))]));
      else if (note.cls === 'IfcCovering') id = w.add('IFCCOVERING', elementArgs(o, 'covering', null, body, [pre(o, ENUM('CEILING'))]));
      else id = w.add('IFCPLATE', elementArgs(o, 'plate', null, body, ifc4 ? [pre(o, '$')] : []));
    } else if ((note.cls === 'IfcWindow' || note.cls === 'IfcDoor') && note.width) {
      const pl = note.placement;
      const rep = brepRep(r, pl);
      const dims = [stepReal(note.height), stepReal(note.width)];
      const args = [gidOf(o, `${note.cls}/${o.name}`), oh, stepString(o.label), o.props?.Description ? stepString(o.props.Description) : '$', otypeOf(o, stepString(note.preset)), placement(pl), rep, tagOf(o), ...dims];
      if (ifc4) args.push(pre(o, note.cls === 'IfcDoor' ? ENUM('DOOR') : ENUM('WINDOW')), ENUM('NOTDEFINED'), '$');
      id = w.add(note.cls === 'IfcDoor' ? 'IFCDOOR' : 'IFCWINDOW', args);
    } else if (note.cls === 'IfcReinforcingBar' && note.paths?.length) {
      // Each bar: a disk of the bar's radius swept along its centre line (bends as short chords).
      const solids = note.paths.map((b) => {
        const pts = b.closed ? [...b.points, b.points[0]] : b.points;
        const curve = w.add('IFCPOLYLINE', [list(pts.map((p) => w.point(p)))]);
        return w.add('IFCSWEPTDISKSOLID', [curve, stepReal(note.diameter / 2), '$', stepReal(0), stepReal(pts.length - 1)]);
      });
      const rep = shapeRep([bodyRep(solids, 'AdvancedSweptSolid')]);
      const area = (Math.PI * (note.diameter / 2) ** 2) / 1e6;
      // SteelGrade, NominalDiameter, CrossSectionArea (m²), BarLength, role / PredefinedType, BarSurface.
      id = w.add('IFCREINFORCINGBAR', elementArgs(o, 'rebar', null, rep, [o.props?.Material ? stepString(o.props.Material) : '$', stepReal(note.diameter), stepReal(area), stepReal(note.barLength), pre(o, ENUM(note.role ?? 'MAIN')), ENUM('TEXTURED')]));
    } else {
      const cls = note.cls ?? 'IfcBuildingElementProxy';
      const rep = brepRep(r);
      const upper = cls.toUpperCase();
      // Attribute tails by class and schema (PredefinedType / ShapeType / CompositionType).
      let extra = [];
      if (['IFCCOLUMN', 'IFCBEAM', 'IFCFURNISHINGELEMENT', 'IFCPLATE'].includes(upper)) extra = ifc4 && upper !== 'IFCFURNISHINGELEMENT' ? ['$'] : [];
      else if (upper === 'IFCROOF' || upper === 'IFCSTAIR') extra = [ENUM('NOTDEFINED')];
      else if (upper === 'IFCRAILING') extra = [ENUM('NOTDEFINED')];
      else if (upper === 'IFCSLAB' || upper === 'IFCCOVERING') extra = [ENUM('NOTDEFINED')];
      else if (upper === 'IFCWALL' || upper === 'IFCWALLSTANDARDCASE') extra = ifc4 ? ['$'] : [];
      else if (upper === 'IFCDOOR' || upper === 'IFCWINDOW') extra = ['$', '$', ...(ifc4 ? ['$', '$', '$'] : [])];
      else if (upper === 'IFCSPACE') extra = ['$'];
      if (extra.length && (ifc4 || ['IFCROOF', 'IFCSTAIR', 'IFCRAILING', 'IFCSLAB', 'IFCCOVERING'].includes(upper)) && !['IFCDOOR', 'IFCWINDOW', 'IFCFURNISHINGELEMENT'].includes(upper)) extra[0] = pre(o, extra[0]);
      const known = ['IFCCOLUMN', 'IFCBEAM', 'IFCFURNISHINGELEMENT', 'IFCPLATE', 'IFCROOF', 'IFCSTAIR', 'IFCRAILING', 'IFCSLAB', 'IFCCOVERING', 'IFCWALL', 'IFCDOOR', 'IFCWINDOW'];
      if (known.includes(upper)) id = w.add(upper, elementArgs(o, cls, null, rep, extra));
      else id = w.add('IFCBUILDINGELEMENTPROXY', elementArgs(o, 'proxy', null, rep, [ifc4 ? pre(o, '$') : '$']));
    }
    productIds.set(o.name, id);
    storeyOf(o.name).elements.push(id);
    count++;
  }

  // ── openings: a box per hosted door / window, voiding its wall and filled by it.
  for (const o of objs) {
    if (o.type !== 'arch.wall' || !productIds.has(o.name)) continue;
    for (const op of doc.results.get(o.name)?.ifc?.openings ?? []) {
      const filler = productIds.get(op.name);
      const profile = w.add('IFCRECTANGLEPROFILEDEF', [ENUM('AREA'), '$', w.add('IFCAXIS2PLACEMENT2D', [w.point([0, 0]), '$']), stepReal(op.width), stepReal(2 * op.depth)]);
      const solid = w.add('IFCEXTRUDEDAREASOLID', [profile, w.axis3([0, 0, 0]), w.dir([0, 0, 1]), stepReal(op.height)]);
      const opening = w.add('IFCOPENINGELEMENT', [guid(`opening/${o.name}/${op.name}`), oh, stepString(`Opening ${op.name}`), '$', '$', placement(op.placement), shapeRep([bodyRep([solid], 'SweptSolid')]), '$', ...(ifc4 ? [ENUM('OPENING')] : [])]);
      w.add('IFCRELVOIDSELEMENT', [guid(`voids/${o.name}/${op.name}`), oh, '$', '$', productIds.get(o.name), opening]);
      if (filler) w.add('IFCRELFILLSELEMENT', [guid(`fills/${o.name}/${op.name}`), oh, '$', '$', opening, filler]);
    }
  }

  // ── property sets typed on the elements (IfcProperties: "Pset_Name.Property=Value" lines, or "Property=Value").
  for (const [name, pid] of productIds) {
    const sets = ifcPropertySets(doc.get(name)?.props?.IfcProperties);
    for (const [pset, entries] of sets) {
      const values = entries.map(([k, v]) => w.add('IFCPROPERTYSINGLEVALUE', [stepString(k), '$', Number.isFinite(Number(v)) && v.trim() !== '' ? `IFCREAL(${stepReal(Number(v))})` : `IFCLABEL(${stepString(v)})`, '$']));
      const set = w.add('IFCPROPERTYSET', [guid(`pset/${name}/${pset}`), oh, stepString(pset), '$', list(values)]);
      w.add('IFCRELDEFINESBYPROPERTIES', [guid(`defines/${name}/${pset}`), oh, '$', '$', list([pid]), set]);
    }
  }

  for (const hook of IFC_EXPORT_HOOKS) hook({ w, doc, productIds, guid, oh, ifc4, list, ENUM, stepString, stepReal });

  // ── relations of the spatial structure.
  w.add('IFCRELAGGREGATES', [guid('agg/project'), oh, '$', '$', project, list([siteId])]);
  w.add('IFCRELAGGREGATES', [guid('agg/site'), oh, '$', '$', siteId, list([buildingId])]);
  w.add('IFCRELAGGREGATES', [guid('agg/building'), oh, '$', '$', buildingId, list(storeys.map((s) => s.id))]);
  for (const s of storeys) {
    if (s.elements.length) w.add('IFCRELCONTAINEDINSPATIALSTRUCTURE', [guid(`contains/${s.obj?.name ?? 'default'}`), oh, '$', '$', list(s.elements), s.id]);
    if (s.spaces.length) w.add('IFCRELAGGREGATES', [guid(`spaces/${s.obj?.name ?? 'default'}`), oh, '$', '$', s.id, list(s.spaces)]);
  }

  const stamp = new Date(now * 1000).toISOString().slice(0, 19);
  const header = [
    'ISO-10303-21;', 'HEADER;',
    `FILE_DESCRIPTION((${ifc4 ? "'ViewDefinition [ReferenceView]'" : "'ViewDefinition [CoordinationView_V2.0]'"}),'2;1');`,
    `FILE_NAME(${stepString(`${doc.label ?? doc.name}.ifc`)},'${stamp}',(${stepString(author || '')}),(${stepString(organization || '')}),'MyOpenCAD','MyOpenCAD','');`,
    `FILE_SCHEMA(('${ifc4 ? 'IFC4' : 'IFC2X3'}'));`, 'ENDSEC;', 'DATA;',
  ];
  return { text: `${[...header, ...w.lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n')}\n`, count };
}

// ───────────────────────── reader

/** Decodes a STEP string's escapes (\X2\…\X0\, \X\hh, \S\c, doubled apostrophes). */
function decodeString(s) {
  return s
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, hex) => { let out = ''; for (let i = 0; i + 3 < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16)); return out; })
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\\\/g, '\\');
}

/** Parses the DATA section: Map(id → { type, args }); args: numbers, strings, { ref }, { enum }, null, '*', arrays, { type, args } (typed values). */
export function parseStep(text) {
  const src = String(text);
  const data = src.indexOf('DATA;');
  if (!/ISO-10303-21/.test(src.slice(0, 200)) || data < 0) throw codeError('format.notIfc', 'not a STEP physical file');
  const schema = (/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i.exec(src) ?? [])[1] ?? '';
  const entities = new Map();
  let i = data + 5;
  const n = src.length;
  const ws = () => { while (i < n) { const c = src[i]; if (c === ' ' || c === '\n' || c === '\r' || c === '\t') i++; else if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; } else break; } };
  const value = () => {
    ws();
    const c = src[i];
    if (c === '(') { i++; const out = []; ws(); if (src[i] === ')') { i++; return out; } for (;;) { out.push(value()); ws(); if (src[i] === ',') { i++; continue; } if (src[i] === ')') { i++; break; } throw codeError('format.badIfc', `at ${i}`); } return out; }
    if (c === "'") { i++; let s = ''; for (;;) { const q = src.indexOf("'", i); if (q < 0) throw codeError('format.badIfc', 'string'); s += src.slice(i, q); i = q + 1; if (src[i] === "'") { s += "'"; i++; } else break; } return decodeString(s); }
    if (c === '#') { i++; let k = i; while (/[0-9]/.test(src[i])) i++; return { ref: Number(src.slice(k, i)) }; }
    if (c === '$') { i++; return null; }
    if (c === '*') { i++; return '*'; }
    if (c === '.') { const e = src.indexOf('.', i + 1); const v = src.slice(i + 1, e); i = e + 1; if (/^[0-9]/.test(v)) { return Number(`0.${v}`); } return { enum: v }; }
    if (/[-+0-9]/.test(c)) { const m = /^[-+]?[0-9]*\.?[0-9]*(?:[eE][-+]?[0-9]+)?/.exec(src.slice(i, i + 40)); i += m[0].length; return Number(m[0]); }
    if (/[A-Za-z]/.test(c)) { let k = i; while (/[A-Za-z0-9_]/.test(src[i])) i++; const type = src.slice(k, i).toUpperCase(); ws(); const args = value(); return { type, args }; }
    throw codeError('format.badIfc', `unexpected ${c} at ${i}`);
  };
  while (i < n) {
    ws();
    if (src.startsWith('ENDSEC', i)) break;
    if (src[i] !== '#') { const semi = src.indexOf(';', i); if (semi < 0) break; i = semi + 1; continue; }
    i++;
    let k = i; while (/[0-9]/.test(src[i])) i++;
    const id = Number(src.slice(k, i));
    ws(); if (src[i] !== '=') throw codeError('format.badIfc', `#${id}`); i++; ws();
    k = i; while (/[A-Za-z0-9_]/.test(src[i])) i++;
    const type = src.slice(k, i).toUpperCase();
    const args = value();
    ws(); if (src[i] === ';') i++;
    entities.set(id, { id, type, args });
  }
  return { schema, entities };
}

const mat = (origin, z, x) => {
  const Z = vnorm(z ?? [0, 0, 1]);
  let X = x ?? [1, 0, 0];
  X = vsub(X, vscale(Z, vdot(X, Z)));
  if (vlen(X) < 1e-9) X = Math.abs(Z[0]) < 0.9 ? vcross([0, 1, 0], Z) : vcross(Z, [0, 0, 1]);
  X = vnorm(X);
  const Y = vcross(Z, X);
  return { o: origin, x: X, y: Y, z: Z };
};
const apply = (m, p) => vadd(m.o, vadd(vscale(m.x, p[0]), vadd(vscale(m.y, p[1]), vscale(m.z, p[2] ?? 0))));
const applyDir = (m, d) => vadd(vscale(m.x, d[0]), vadd(vscale(m.y, d[1]), vscale(m.z, d[2] ?? 0)));
const compose2 = (a, b) => ({ o: apply(a, b.o), x: applyDir(a, b.x), y: applyDir(a, b.y), z: applyDir(a, b.z) });
const IDM = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** The model of an IFC file: products with their class, names, placement frame and geometry, and the relations. */
export function readIfc(text) {
  const { schema, entities } = parseStep(text);
  const get = (r) => (r && typeof r === 'object' && 'ref' in r ? entities.get(r.ref) : null);
  // Length unit: millimetres (or metres etc. scaled to millimetres).
  let scale = 1000;
  for (const e of entities.values()) {
    if (e.type !== 'IFCSIUNIT' || e.args[1]?.enum !== 'LENGTHUNIT') continue;
    const prefix = e.args[2]?.enum ?? null;
    scale = { MILLI: 1, CENTI: 10, DECI: 100, KILO: 1e6 }[prefix] ?? 1000;
  }
  const S = (v) => v * scale;
  const pt = (r) => { const e = get(r); return e ? e.args[0].map((v) => S(v)).concat([0, 0, 0]).slice(0, 3) : [0, 0, 0]; };
  const dir = (r) => { const e = get(r); return e ? e.args[0].concat([0, 0, 0]).slice(0, 3) : null; };
  const axisFrame = (r) => {
    const e = get(r);
    if (!e) return IDM;
    if (e.type === 'IFCAXIS2PLACEMENT2D') { const xd = dir(e.args[1]); return mat(pt(e.args[0]), [0, 0, 1], xd ? [xd[0], xd[1], 0] : null); }
    return mat(pt(e.args[0]), dir(e.args[1]), dir(e.args[2]));
  };
  const memo = new Map();
  const placementFrame = (r) => {
    const e = get(r);
    if (!e || e.type !== 'IFCLOCALPLACEMENT') return IDM;
    if (memo.has(e.id)) return memo.get(e.id);
    const parent = e.args[0] ? placementFrame(e.args[0]) : IDM;
    const m = compose2(parent, axisFrame(e.args[1]));
    memo.set(e.id, m);
    return m;
  };
  const curvePoints = (r) => {
    const e = get(r);
    if (!e) return [];
    if (e.type === 'IFCPOLYLINE') { const pts = e.args[0].map(pt); if (pts.length > 1 && vlen(vsub(pts[0], pts[pts.length - 1])) < 1e-6) pts.pop(); return pts; }
    if (e.type === 'IFCINDEXEDPOLYCURVE') { const list2 = get(e.args[0])?.args[0] ?? []; const pts = list2.map((c) => c.map((v) => S(v)).concat([0, 0, 0]).slice(0, 3)); if (pts.length > 1 && vlen(vsub(pts[0], pts[pts.length - 1])) < 1e-6) pts.pop(); return pts; }
    return [];
  };
  /** A profile as plan loops (local 2D): { outer, holes }. */
  const profileLoops = (r) => {
    const e = get(r);
    if (!e) return null;
    if (e.type === 'IFCARBITRARYCLOSEDPROFILEDEF') return { outer: curvePoints(e.args[2]), holes: [] };
    if (e.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS') return { outer: curvePoints(e.args[2]), holes: (e.args[3] ?? []).map(curvePoints) };
    if (e.type === 'IFCRECTANGLEPROFILEDEF') {
      const f = axisFrame(e.args[2]); const a = S(e.args[3]) / 2; const b = S(e.args[4]) / 2;
      return { outer: [[-a, -b, 0], [a, -b, 0], [a, b, 0], [-a, b, 0]].map((p) => apply(f, p)), holes: [], rect: { x: 2 * a, y: 2 * b } };
    }
    if (e.type === 'IFCCIRCLEPROFILEDEF') {
      const f = axisFrame(e.args[2]); const rr = S(e.args[3]);
      return { outer: Array.from({ length: 48 }, (_, k) => apply(f, [rr * Math.cos((2 * Math.PI * k) / 48), rr * Math.sin((2 * Math.PI * k) / 48), 0])), holes: [] };
    }
    return null;
  };
  /** Geometry items of a representation: [{ kind: 'extrusion', outer, holes, dir, depth } | { kind: 'brep', faces: [[p, …]] }] in object coordinates. */
  const items = (shapeRef) => {
    const out = { body: [], axis: null };
    const shape = get(shapeRef);
    for (const repRef of shape?.args[2] ?? []) {
      const rep = get(repRef);
      if (!rep) continue;
      const ident = String(rep.args[1] ?? '');
      for (const itRef of rep.args[3] ?? []) {
        let it = get(itRef);
        let local = IDM;
        if (it?.type === 'IFCMAPPEDITEM') { const map = get(it.args[0]); local = axisFrame(map?.args[0]); const inner = get(map?.args[1]); for (const r2 of inner?.args[3] ?? []) { const sub = get(r2); if (sub) addItem(sub, local, out, ident); } continue; }
        if (it) addItem(it, local, out, ident);
      }
    }
    return out;
  };
  const addItem = (it, local, out, ident) => {
    if (ident === 'Axis' || it.type === 'IFCPOLYLINE') { if (it.type === 'IFCPOLYLINE') { const e = it.args[0].map(pt); out.axis = e.map((p) => apply(local, p)); } return; }
    if (it.type === 'IFCSWEPTDISKSOLID') {
      const curve = get(it.args[0]);
      if (curve?.type !== 'IFCPOLYLINE') return;
      let points = curve.args[0].map((r) => apply(local, pt(r)));
      const closed = points.length > 3 && vlen(vsub(points[0], points[points.length - 1])) < 1e-6;
      if (closed) points = points.slice(0, -1);
      if (points.length >= 2) out.body.push({ kind: 'disk', points, closed, radius: S(Number(it.args[1]) || 0) });
    } else if (it.type === 'IFCEXTRUDEDAREASOLID') {
      const prof = profileLoops(it.args[0]);
      if (!prof || prof.outer.length < 3) return;
      const f = compose2(local, axisFrame(it.args[1]));
      const d = applyDir(f, dir(it.args[2]) ?? [0, 0, 1]);
      out.body.push({ kind: 'extrusion', outer: prof.outer.map((p) => apply(f, p)), holes: prof.holes.map((h) => h.map((p) => apply(f, p))), dir: vnorm(d), depth: S(it.args[3]), rect: prof.rect ?? null });
    } else if (it.type === 'IFCFACETEDBREP' || it.type === 'IFCFACETEDBREPWITHVOIDS') {
      const shell = get(it.args[0]);
      const faces = [];
      for (const fr of shell?.args[0] ?? []) {
        const face = get(fr);
        for (const br of face?.args[0] ?? []) {
          const bound = get(br);
          if (bound?.type !== 'IFCFACEOUTERBOUND' && (face.args[0].length > 1)) continue;
          const loop = get(bound?.args[0]);
          if (loop?.type !== 'IFCPOLYLOOP') continue;
          let pts = loop.args[0].map((r) => apply(local, pt(r)));
          if (bound.args[1]?.enum === 'F') pts = pts.reverse();
          faces.push(pts);
        }
      }
      if (faces.length) out.body.push({ kind: 'brep', faces });
    }
  };
  const PRODUCTS = new Set(['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCSLAB', 'IFCSLABSTANDARDCASE', 'IFCDOOR', 'IFCWINDOW', 'IFCSPACE', 'IFCCOLUMN', 'IFCBEAM', 'IFCROOF', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCRAILING', 'IFCFURNISHINGELEMENT', 'IFCBUILDINGELEMENTPROXY', 'IFCCOVERING', 'IFCPLATE', 'IFCMEMBER', 'IFCFOOTING', 'IFCRAMP', 'IFCCURTAINWALL', 'IFCOPENINGELEMENT', 'IFCREINFORCINGBAR']);
  const products = new Map();
  const spatial = new Map();
  for (const e of entities.values()) {
    if (PRODUCTS.has(e.type)) {
      products.set(e.id, { id: e.id, cls: e.type, name: e.args[2] ?? '', objectType: e.args[4] ?? '', tag: e.args[7] ?? '', frame: placementFrame(e.args[5]), geometry: items(e.args[6]), args: e.args });
    } else if (e.type === 'IFCBUILDINGSTOREY' || e.type === 'IFCBUILDING' || e.type === 'IFCSITE') {
      spatial.set(e.id, { id: e.id, cls: e.type, name: e.args[2] ?? '', elevation: e.type === 'IFCBUILDINGSTOREY' ? S(Number(e.args[9]) || 0) : 0, children: [] });
    }
  }
  const voids = []; const fills = [];
  for (const e of entities.values()) {
    if (e.type === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') { const s = spatial.get(e.args[5]?.ref); if (s) s.children.push(...(e.args[4] ?? []).map((r) => r.ref)); }
    else if (e.type === 'IFCRELAGGREGATES') { const s = spatial.get(e.args[4]?.ref); if (s) s.children.push(...(e.args[5] ?? []).map((r) => r.ref)); }
    else if (e.type === 'IFCRELVOIDSELEMENT') voids.push({ host: e.args[4]?.ref, opening: e.args[5]?.ref });
    else if (e.type === 'IFCRELFILLSELEMENT') fills.push({ opening: e.args[4]?.ref, element: e.args[5]?.ref });
  }
  return { schema, scale, products, spatial, voids, fills };
}

// ───────────────────────── reader → document

const worldLoop = (frame, pts) => pts.map((p) => apply(frame, p));

/** Width and alignment of a wall from its plan outline and axis: the outline's sides across the first axis segment's middle. */
function wallSidesFromOutline(axis, outline, holes = []) {
  const a = axis[0]; const b = axis[1];
  const d = vnorm(vsub(b, a)); const nrm = [-d[1], d[0], 0];
  const m = vscale(vadd(a, b), 0.5);
  const hits = [];
  for (const loop of [outline, ...holes]) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i]; const q = loop[(i + 1) % loop.length];
      // Intersection of the line m + s·nrm with segment p–q (in plan).
      const e = vsub(q, p);
      const den = nrm[0] * e[1] - nrm[1] * e[0];
      if (Math.abs(den) < 1e-12) continue;
      const w = vsub(p, m);
      const s = (w[0] * e[1] - w[1] * e[0]) / den;
      const t = (w[0] * nrm[1] - w[1] * nrm[0]) / den;
      if (t >= -1e-9 && t <= 1 + 1e-9) hits.push(s);
    }
  }
  hits.sort((x, y) => x - y);
  // The stretch between two crossings that is inside the wall and holds the axis.
  const inPlan = (s) => { const p = vadd(m, vscale(nrm, s)); return insideLoop(p, outline) && !holes.some((h) => insideLoop(p, h)); };
  let left = NaN; let right = NaN;
  for (let i = 0; i + 1 < hits.length; i++) {
    const lo = hits[i]; const hi = hits[i + 1];
    if (hi - lo < 1e-6 || lo > 1e-4 || hi < -1e-4) continue;
    if (inPlan((lo + hi) / 2)) { right = lo; left = hi; break; }
  }
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const width = left - right;
  const tol = Math.max(1e-3, width * 1e-4);
  const align = Math.abs(right) < tol ? 'Left' : Math.abs(left) < tol ? 'Right' : 'Center';
  return { width, align, shift: align === 'Center' ? (left + right) / 2 : 0 };
}

function insideLoop(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A kernel solid of geometry items in world coordinates. */
function solidOf(R, frame, body) {
  const out = [];
  for (const g of body) {
    let s;
    if (g.kind === 'disk') {
      const pts = worldLoop(frame, g.points);
      s = sweepBar(R, barPieces(pts, g.closed, 2 * g.radius).pieces, 2 * g.radius);
    } else if (g.kind === 'extrusion') {
      const outer = worldLoop(frame, g.outer);
      const d = applyDir(frame, g.dir);
      s = prism(R, polygonFace(R, outer), vscale(d, g.depth));
      for (const h of g.holes) s = s.cut(prism(R, polygonFace(R, worldLoop(frame, h).map((p) => vsub(p, d))), vscale(d, g.depth + 2)));
    } else {
      const points = []; const index = new Map(); const faces = [];
      for (const f of g.faces) {
        faces.push(f.map((p) => { const q = apply(frame, p); const k = q.map((v) => Math.round(v * 1e4)).join(','); if (!index.has(k)) { index.set(k, points.length); points.push(q); } return index.get(k); }));
      }
      s = polyhedron(R, points, faces);
    }
    out.push(s);
  }
  return out.length === 1 ? out[0] : R.makeCompound(out);
}

/** The frame as a placement. */
const framePlacement = (f) => placementFromFrame({ origin: f.o, xDir: f.x, normal: f.z });

/**
 * Adds the objects of an IFC file to a document: walls (from their axis and body), slabs, spaces, doors and
 * windows (cutting their walls again), levels, building and site; other products become BIM elements kept as
 * shapes. Returns the names made.
 */
export function importIfc(doc, R, text, { name = 'IFC' } = {}) {
  const model = readIfc(text);
  const made = [];
  const nameOf = new Map();
  const add = (type, props, label) => { const o = doc.addObject(type, { props, label: label ? doc.uniqueLabel(String(label)) : undefined }); made.push(o.name); return o.name; };
  const element = (p, cls) => {
    if (!p.geometry.body.length || !R) return null;
    try {
      const s = solidOf(R, p.frame, p.geometry.body);
      return add('arch.element', { Brep: brepText(R, s), IfcClass: cls, Source: name }, p.name || cls);
    } catch { return null; }
  };
  const clsName = (t) => ({ IFCWALL: 'IfcWall', IFCWALLSTANDARDCASE: 'IfcWall', IFCSLAB: 'IfcSlab', IFCCOLUMN: 'IfcColumn', IFCBEAM: 'IfcBeam', IFCROOF: 'IfcRoof', IFCSTAIR: 'IfcStair', IFCSTAIRFLIGHT: 'IfcStairFlight', IFCRAILING: 'IfcRailing', IFCFURNISHINGELEMENT: 'IfcFurnishingElement', IFCCOVERING: 'IfcCovering', IFCPLATE: 'IfcPlate', IFCMEMBER: 'IfcMember', IFCFOOTING: 'IfcFooting', IFCRAMP: 'IfcRamp', IFCCURTAINWALL: 'IfcCurtainWall', IFCREINFORCINGBAR: 'IfcReinforcingBar' })[t] ?? 'IfcBuildingElementProxy';
  const openingHost = new Map(model.voids.map((v) => [v.opening, v.host]));
  const fillHost = new Map(model.fills.map((f) => [f.element, openingHost.get(f.opening)]));
  // Walls, slabs and spaces first (openings refer to walls).
  const order = [...model.products.values()].sort((a, b) => (/WALL/.test(b.cls) ? 1 : 0) - (/WALL/.test(a.cls) ? 1 : 0));
  for (const p of order) {
    if (p.cls === 'IFCOPENINGELEMENT' || p.cls === 'IFCDOOR' || p.cls === 'IFCWINDOW') continue;
    const disks = p.geometry.body.filter((g) => g.kind === 'disk');
    if (p.cls === 'IFCREINFORCINGBAR' && disks.length && disks.length === p.geometry.body.length) {
      // Bars come back as rebar along their centre lines (the host link is not in the file).
      const d = (Number(p.args[9]) || 0) * model.scale || 2 * disks[0].radius;
      const role = p.args[12]?.enum ?? '';
      const paths = disks.map((g) => ({ points: worldLoop(p.frame, g.points), closed: g.closed }));
      const n = add('arch.rebar', { Paths: paths, Diameter: d, Shape: role === 'LIGATURE' || role === 'SHEAR' ? (paths.every((x) => x.closed) ? 'ClosedStirrup' : 'U') : 'Straight', BendRadius: d / 2, Material: typeof p.args[8] === 'string' ? p.args[8] : '' }, p.name || 'Rebar');
      nameOf.set(p.id, n);
      continue;
    }
    const ext = p.geometry.body.length === 1 && p.geometry.body[0].kind === 'extrusion' ? p.geometry.body[0] : null;
    const vertical = ext && Math.abs(Math.abs(applyDir(p.frame, ext.dir)[2]) - 1) < 1e-6;
    let n = null;
    if (/^IFCWALL/.test(p.cls) && vertical && p.geometry.axis?.length >= 2) {
      const outer = worldLoop(p.frame, ext.outer); const holes = ext.holes.map((h) => worldLoop(p.frame, h));
      const up = applyDir(p.frame, ext.dir)[2] > 0;
      const z0 = up ? outer[0][2] : outer[0][2] - ext.depth;
      let axis = worldLoop(p.frame, p.geometry.axis).map((q) => [q[0], q[1], z0]);
      const closed = holes.length > 0;
      const sides = wallSidesFromOutline(axis, outer, holes);
      if (sides) {
        n = add('arch.wall', { Points: axis, Closed: closed, Width: sides.width, Height: ext.depth, Align: sides.align, Placement: { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 } }, p.name || 'Wall');
      }
    } else if ((p.cls === 'IFCSLAB' || p.cls === 'IFCSPACE' || p.cls === 'IFCCOVERING') && vertical) {
      const outer = worldLoop(p.frame, ext.outer);
      const down = applyDir(p.frame, ext.dir)[2] < 0;
      if (p.cls === 'IFCSLAB') {
        const top = down ? outer : outer.map((q) => [q[0], q[1], q[2] + ext.depth]);
        n = add('arch.floor', { Points: top, Thickness: ext.depth }, p.name || 'Slab');
      } else if (p.cls === 'IFCSPACE') {
        const base = down ? outer.map((q) => [q[0], q[1], q[2] - ext.depth]) : outer;
        n = add('arch.space', { Points: base, Height: ext.depth, Usage: p.args[7] ?? '' }, p.name || 'Space');
      } else {
        const base = down ? outer.map((q) => [q[0], q[1], q[2] - ext.depth]) : outer;
        n = add('arch.ceiling', { Points: base, Thickness: ext.depth, Elevation: 0 }, p.name || 'Ceiling');
      }
    }
    if (!n) n = element(p, clsName(p.cls));
    if (n) nameOf.set(p.id, n);
  }
  for (const p of model.products.values()) {
    if (p.cls !== 'IFCDOOR' && p.cls !== 'IFCWINDOW') continue;
    const door = p.cls === 'IFCDOOR';
    const host = nameOf.get(fillHost.get(p.id));
    const presets = door ? ['Single', 'Double'] : ['Fixed', 'Casement', 'Sliding'];
    const preset = presets.includes(p.objectType) ? p.objectType : door ? 'Single' : 'Casement';
    const height = (Number(p.args[8]) || 0) * model.scale; const width = (Number(p.args[9]) || 0) * model.scale;
    if (!(height > 0 && width > 0)) { const n = element(p, door ? 'IfcDoor' : 'IfcWindow'); if (n) nameOf.set(p.id, n); continue; }
    const n = add(door ? 'arch.door' : 'arch.window', { Preset: preset, Width: width, Height: height, Hosts: host ? [host] : [], Placement: framePlacement(p.frame) }, p.name || (door ? 'Door' : 'Window'));
    nameOf.set(p.id, n);
  }
  // The IFC attributes stay with the objects, so writing the file again keeps each entity's GlobalId.
  for (const [pid, n] of nameOf) {
    const p = model.products.get(pid); const o = doc.get(n);
    if (!p || !o) continue;
    const attrs = { IfcGlobalId: isIfcGuid(p.args?.[0]) ? p.args[0] : '', IfcTag: typeof p.tag === 'string' ? p.tag : '', IfcObjectType: typeof p.objectType === 'string' && p.cls !== 'IFCDOOR' && p.cls !== 'IFCWINDOW' ? p.objectType : '' };
    if (typeof p.args?.[3] === 'string' && p.args[3]) attrs.Description = p.args[3];
    for (const [k, v] of Object.entries(attrs)) if (v) doc.setPropRaw(o, k, v);
  }
  // The spatial structure (storeys hold their elements; a building its storeys; a site its building).
  const groupOf = new Map();
  const byKind = { IFCBUILDINGSTOREY: 'arch.level', IFCBUILDING: 'arch.building', IFCSITE: 'arch.site' };
  for (const kind of ['IFCBUILDINGSTOREY', 'IFCBUILDING', 'IFCSITE']) {
    for (const s of model.spatial.values()) {
      if (s.cls !== kind) continue;
      const members = s.children.map((c) => nameOf.get(c) ?? groupOf.get(c)).filter(Boolean);
      const n = add(byKind[kind], { Group: members, Elevation: s.elevation }, s.name || kind);
      groupOf.set(s.id, n);
    }
  }
  return made;
}

// ───────────────────────── the format

defineFormat('ifc', {
  ext: ['ifc'], ko: 'IFC 건물 정보 모델', en: 'IFC building model', binary: false, kind: '3d', mime: 'application/x-step',
  import: async (data, { doc, R, name }) => importIfc(doc, R, asText(data), { name: stemOf(name) }),
  export: async (names, { doc, options = {} }) => writeIfc(doc, names, { schema: IFC_SCHEMAS.includes(options.ifcSchema) ? options.ifcSchema : 'IFC4', author: doc.meta?.author ?? '', organization: doc.meta?.company ?? '' }).text,
});

export { framePlacement };
void frameOf; void normalizePlacement;
