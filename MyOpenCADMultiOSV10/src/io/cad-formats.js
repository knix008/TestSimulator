// Exact (B-rep) exchange formats: STEP (the modelling kernel's own reader and writer), IGES (the full OpenCASCADE
// build, in a worker in the app), BREP text, XT (cad/parasolid-brep.js, also in the worker) and the FCStd
// document format (a zip of Document.xml, GuiDocument.xml and one BREP file per shape). Imported shapes become
// 'part.feature' objects (exact BREP text in props.Brep); FCStd primitives and booleans whose properties map cleanly
// become this app's own parametric types.
import { defineFormat, asText, asBytes, stemOf } from './formats.js';
import { brepText, shapeFromBrepText } from '../core/geom.js';
import { normalizePlacement } from '../core/placement.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

const formatError = (code, message) => Object.assign(new Error(message ?? code), { code });

// ───────────────────────── shapes in and out

/** The pieces of an imported shape, each a document object: its solids, then shells outside solids, then the
 *  loose faces (one piece), then the loose edges (one piece). */
export function topLevelPieces(R, shape) {
  const oc = R.getOC();
  const E = oc.TopAbs_ShapeEnum;
  const explore = (kind, avoid) => {
    const out = [];
    const ex = new oc.TopExp_Explorer(shape.wrapped, kind, avoid);
    try { for (; ex.More(); ex.Next()) out.push(R.cast(ex.Current())); } finally { ex.delete(); }
    return out;
  };
  const pieces = [...explore(E.TopAbs_SOLID, E.TopAbs_SHAPE), ...explore(E.TopAbs_SHELL, E.TopAbs_SOLID)];
  const faces = explore(E.TopAbs_FACE, E.TopAbs_SHELL);
  if (faces.length) pieces.push(faces.length === 1 ? faces[0] : R.makeCompound(faces));
  const edges = explore(E.TopAbs_EDGE, E.TopAbs_FACE);
  if (edges.length) pieces.push(edges.length === 1 ? edges[0] : R.makeCompound(edges));
  if (!pieces.length) {
    const vertices = explore(E.TopAbs_VERTEX, E.TopAbs_EDGE);
    if (vertices.length) pieces.push(vertices.length === 1 ? vertices[0] : R.makeCompound(vertices));
  }
  return pieces;
}

/** One 'part.feature' per piece of the shape, labelled after the file. Returns the names. */
function addPieces(doc, R, shape, fileName, { split = true } = {}) {
  const pieces = split ? topLevelPieces(R, shape) : [shape];
  if (!pieces.length) throw formatError('format.empty', 'the file holds no shape');
  const stem = stemOf(fileName);
  return pieces.map((piece, i) => doc.addObject('part.feature', {
    name: stem,
    label: pieces.length === 1 ? stem : `${stem} ${i + 1}`,
    props: { Brep: brepText(R, piece), Source: String(fileName ?? '').split(/[\\/]/).pop() },
  }).name);
}

/** The shapes to export: the named objects' built shapes (every visible object with a shape when none is named). */
function shapesToExport(doc, names) {
  let list = (names ?? []).filter((n) => doc.results.get(n)?.shape);
  if (!list.length && !(names?.length)) list = doc.roots().filter((o) => o.view?.Visibility !== false && doc.results.get(o.name)?.shape).map((o) => o.name);
  if (!list.length) throw formatError('format.nothing', 'nothing to export: no object with a shape');
  return list.map((n) => ({ name: n, obj: doc.get(n), shape: doc.results.get(n).shape }));
}

/** One shape (a compound of several) — copies, the results stay untouched. */
function exportShape(R, items) {
  const shapes = items.map((i) => i.shape.clone());
  return shapes.length === 1 ? shapes[0] : R.makeCompound(shapes);
}

// ───────────────────────── the full kernel's jobs (a worker in the app, the same thread under Node)

let worker = null;
let workerFailed = false;
let jobId = 0;
const waiting = new Map();

function formatsWorker() {
  if (worker || workerFailed) return worker;
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('../workers/formats-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const { id, type, result, message, code } = event.data ?? {};
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (type === 'done') w.resolve(result); else w.reject(formatError(code ?? 'format.error', message));
    };
    worker.onerror = (event) => {
      // The worker could not start: these jobs run here from now on.
      workerFailed = true; worker = null;
      for (const [id, w] of waiting) { waiting.delete(id); w.fallback(); }
      event.preventDefault?.();
    };
  } catch { workerFailed = true; worker = null; }
  return worker;
}

async function runHere(message) {
  const { formatsJob } = await import('../workers/formats-jobs.js');
  return formatsJob(message);
}

/** Runs a formats-worker job ({ kind: 'import-iges' | 'export-iges' | 'import-xt' | 'export-xt' | 'set-tolerance', … }). */
export function formatsJob(message) {
  const w = formatsWorker();
  if (!w) return runHere(message);
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    waiting.set(id, { resolve, reject, fallback: () => runHere(message).then(resolve, reject) });
    const data = message.data instanceof Uint8Array ? message.data.slice().buffer : message.data;
    w.postMessage({ id, ...message, data });
  });
}

// ───────────────────────── STEP

defineFormat('step', {
  ext: ['step', 'stp'], ko: 'STEP', en: 'STEP', binary: true, kind: '3d', mime: 'model/step',
  import: async (data, { doc, R, name }) => {
    const shape = await R.importSTEP(new Blob([asBytes(data)]));
    if (!shape) throw formatError('format.empty', 'the STEP file holds no shape');
    return addPieces(doc, R, shape, name);
  },
  export: async (names, { doc, R, options = {} }) => {
    const items = shapesToExport(doc, names);
    const blob = R.exportSTEP(items.map((i) => ({ shape: i.shape.clone(), name: i.obj?.label ?? i.name, color: i.obj?.view?.ShapeColor })), { unit: options.unit ?? 'mm' });
    return new Uint8Array(await blob.arrayBuffer());
  },
});

// ───────────────────────── BREP

defineFormat('brep', {
  ext: ['brep', 'brp'], ko: 'BREP', en: 'BREP', binary: false, kind: '3d', mime: 'text/plain',
  import: async (data, { doc, R, name }) => addPieces(doc, R, shapeFromBrepText(R, asText(data)), name),
  export: async (names, { doc, R }) => brepText(R, exportShape(R, shapesToExport(doc, names))),
});

// ───────────────────────── IGES

defineFormat('iges', {
  ext: ['iges', 'igs'], ko: 'IGES', en: 'IGES', binary: true, kind: '3d', mime: 'model/iges',
  import: async (data, { doc, R, name }) => {
    const brep = await formatsJob({ kind: 'import-iges', data: asBytes(data) });
    return addPieces(doc, R, shapeFromBrepText(R, brep), name);
  },
  export: async (names, { doc, R, options = {} }) => formatsJob({
    kind: 'export-iges', brep: brepText(R, exportShape(R, shapesToExport(doc, names))),
    unit: String(options.unit ?? 'MM').toUpperCase(), mode: options.mode === 'faces' ? 'faces' : 'brep',
  }),
});

// ───────────────────────── XT (text and neutral binary)

defineFormat('xt', {
  ext: ['x_t', 'xmt_txt', 'x_b', 'xmt_bin'], ko: 'XT', en: 'XT', binary: true, kind: '3d', mime: 'application/octet-stream',
  import: async (data, { doc, R, name }) => {
    const r = await formatsJob({ kind: 'import-xt', data: asBytes(data) });
    return addPieces(doc, R, shapeFromBrepText(R, r.brep), name);
  },
  export: async (names, { doc, R, name, options = {} }) => {
    const binary = options.binary ?? /\.(x_b|xmt_bin)$/i.test(String(name ?? ''));
    return formatsJob({ kind: 'export-xt', brep: brepText(R, exportShape(R, shapesToExport(doc, names))), binary, file: String(name ?? '').split(/[\\/]/).pop() });
  },
});

// ───────────────────────── a small XML reader and writer (the FCStd files)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e] ?? m;
});
const encodeXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');

/** Parses XML into { name, attrs, children, text } (enough for the document files: no DTD, no namespaces). */
export function parseXml(text) {
  const s = String(text);
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(s))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeXml(a[2] ?? a[3] ?? '');
      const node = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] != null) top.text += decodeXml(m[6]);
  }
  return root;
}

const child = (node, name) => node?.children.find((c) => c.name === name) ?? null;
const childrenNamed = (node, name) => node?.children.filter((c) => c.name === name) ?? [];

// ───────────────────────── FCStd: reading

/** Property elements of an object's <Properties>: name → { type, node (the value element) }. */
function propertiesOf(objectNode) {
  const out = new Map();
  for (const p of childrenNamed(child(objectNode, 'Properties'), 'Property')) out.set(p.attrs.name, { type: p.attrs.type ?? '', node: p.children[0] ?? null, el: p });
  return out;
}

const num = (prop) => { const v = Number(prop?.node?.attrs.value); return Number.isFinite(v) ? v : null; };
const bool = (prop) => (prop?.node ? prop.node.attrs.value === 'true' : null);
const str = (prop) => prop?.node?.attrs.value ?? null;
const link = (prop) => (prop?.node?.name === 'Link' ? prop.node.attrs.value || null : null);
const linkList = (prop) => (prop?.node?.name === 'LinkList' ? childrenNamed(prop.node, 'Link').map((l) => l.attrs.value).filter(Boolean) : null);
const vector = (prop) => (prop?.node?.name === 'PropertyVector' ? ['valueX', 'valueY', 'valueZ'].map((k) => Number(prop.node.attrs[k]) || 0) : null);

/** A placement element: axis-angle when written, else the quaternion. */
function placementOf(prop) {
  const a = prop?.node?.attrs;
  if (!a) return null;
  const base = [Number(a.Px) || 0, Number(a.Py) || 0, Number(a.Pz) || 0];
  if (a.A != null && a.Ox != null) return normalizePlacement({ base, axis: [Number(a.Ox) || 0, Number(a.Oy) || 0, Number(a.Oz) || 1], angle: (Number(a.A) * 180) / Math.PI });
  const [x, y, z, w] = [a.Q0, a.Q1, a.Q2, a.Q3].map((v) => Number(v) || 0);
  const s = Math.hypot(x, y, z);
  const angle = s < 1e-15 ? 0 : (2 * Math.atan2(s, w) * 180) / Math.PI;
  return normalizePlacement({ base, axis: s < 1e-15 ? [0, 0, 1] : [x / s, y / s, z / s], angle });
}

/** The colour of a packed RGBA value (red in the high byte). */
const packedColor = (v) => { const n = Number(v) >>> 0; return `#${[24, 16, 8].map((sh) => ((n >>> sh) & 255).toString(16).padStart(2, '0')).join('')}`; };
const packColor = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '')); return m ? ((parseInt(m[1], 16) << 8) >>> 0) : 0xccccd400; };

/** The parametric types an FCStd object maps to, with the properties to read (null: use its shape file). */
const FCSTD_TYPES = {
  'Part::Box': { type: 'part.box', props: (p) => need({ Length: num(p.get('Length')), Width: num(p.get('Width')), Height: num(p.get('Height')) }) },
  'Part::Cylinder': { type: 'part.cylinder', props: (p) => need({ Radius: num(p.get('Radius')), Height: num(p.get('Height')), Angle: num(p.get('Angle')) ?? 360 }) },
  'Part::Sphere': { type: 'part.sphere', props: (p) => need({ Radius: num(p.get('Radius')), Angle1: num(p.get('Angle1')) ?? -90, Angle2: num(p.get('Angle2')) ?? 90, Angle3: num(p.get('Angle3')) ?? 360 }) },
  'Part::Cone': { type: 'part.cone', props: (p) => need({ Radius1: num(p.get('Radius1')), Radius2: num(p.get('Radius2')), Height: num(p.get('Height')), Angle: num(p.get('Angle')) ?? 360 }) },
  'Part::Torus': {
    type: 'part.torus',
    props: (p) => {
      // Only the full tube section maps (this app's torus has no latitude limits).
      const a1 = num(p.get('Angle1')) ?? -180; const a2 = num(p.get('Angle2')) ?? 180;
      if (a1 > -180 + 1e-9 || a2 < 180 - 1e-9) return null;
      return need({ Radius1: num(p.get('Radius1')), Radius2: num(p.get('Radius2')), Angle3: num(p.get('Angle3')) ?? 360 });
    },
  },
  'Part::Cut': { type: 'part.cut', links: true, placement: false, props: (p) => need({ Base: link(p.get('Base')), Tool: link(p.get('Tool')), Refine: bool(p.get('Refine')) ?? false }) },
  'Part::Fuse': { type: 'part.fuse', links: true, placement: false, props: (p) => { const a = link(p.get('Base')); const b = link(p.get('Tool')); return a && b ? { Shapes: [a, b], Refine: bool(p.get('Refine')) ?? false } : null; } },
  'Part::MultiFuse': { type: 'part.fuse', links: true, placement: false, props: (p) => { const s = linkList(p.get('Shapes')); return s?.length >= 1 ? { Shapes: s, Refine: bool(p.get('Refine')) ?? false } : null; } },
  'Part::Common': { type: 'part.common', links: true, placement: false, props: (p) => { const a = link(p.get('Base')); const b = link(p.get('Tool')); return a && b ? { Shapes: [a, b], Refine: bool(p.get('Refine')) ?? false } : null; } },
  'Part::MultiCommon': { type: 'part.common', links: true, placement: false, props: (p) => { const s = linkList(p.get('Shapes')); return s?.length >= 2 ? { Shapes: s, Refine: bool(p.get('Refine')) ?? false } : null; } },
  'Part::Extrusion': {
    type: 'part.extrude', links: true, placement: false,
    props: (p) => {
      const base = link(p.get('Base'));
      const mode = Number(p.get('DirMode')?.node?.attrs.value ?? 0); // 0 Custom, 1 Edge, 2 Normal
      if (!base || mode === 1) return null;
      const dir = vector(p.get('Dir')) ?? [0, 0, 1];
      let fwd = num(p.get('LengthFwd')) ?? 0; const rev = num(p.get('LengthRev')) ?? 0;
      // Both lengths 0: the direction's length is the length.
      if (Math.abs(fwd) < 1e-12 && Math.abs(rev) < 1e-12) fwd = Math.hypot(...dir);
      return {
        Base: base, DirMode: mode === 2 ? 'Normal' : 'Custom', Dir: dir, LengthFwd: fwd, LengthRev: rev,
        Solid: bool(p.get('Solid')) ?? false, Reversed: bool(p.get('Reversed')) ?? false, Symmetric: bool(p.get('Symmetric')) ?? false, TaperAngle: num(p.get('TaperAngle')) ?? 0,
      };
    },
  },
};
/** Null when a needed value is missing. */
function need(props) { return Object.values(props).every((v) => v != null) ? props : null; }

const linkTargets = (props) => [props.Base, props.Tool, ...(props.Shapes ?? [])].filter(Boolean);

/** Visibility and colour of each object from GuiDocument.xml: name → { Visibility, ShapeColor }. */
function guiViews(files) {
  const out = new Map();
  const bytes = files['GuiDocument.xml'];
  if (!bytes) return out;
  const root = parseXml(strFromU8(bytes));
  const data = child(child(root, 'Document'), 'ViewProviderData');
  for (const vp of childrenNamed(data, 'ViewProvider')) {
    const props = propertiesOf(vp);
    const view = {};
    const vis = bool(props.get('Visibility'));
    if (vis != null) view.Visibility = vis;
    const color = props.get('ShapeColor')?.node;
    if (color?.name === 'PropertyColor' && color.attrs.value != null) view.ShapeColor = packedColor(color.attrs.value);
    const tr = num(props.get('Transparency'));
    if (tr != null) view.Transparency = tr;
    out.set(vp.attrs.name, view);
  }
  return out;
}

/** Imports an FCStd document (zip bytes) into `doc`. Returns the new object names. */
export function importFcstd(data, { doc, name, options = {} }) {
  let files;
  try { files = unzipSync(asBytes(data)); } catch { throw formatError('format.badFile', 'not an FCStd file (zip expected)'); }
  if (!files['Document.xml']) throw formatError('format.badFile', 'Document.xml is missing');
  const root = parseXml(strFromU8(files['Document.xml']));
  const docNode = child(root, 'Document');
  const objectTypes = new Map(childrenNamed(child(docNode, 'Objects'), 'Object').map((o) => [o.attrs.name, o.attrs.type ?? '']));
  const order = [...objectTypes.keys()];
  const data2 = new Map(childrenNamed(child(docNode, 'ObjectData'), 'Object').map((o) => [o.attrs.name, propertiesOf(o)]));
  const views = guiViews(files);

  // What each object becomes: a native type, or a shape from its BREP file, or nothing.
  const plan = new Map();
  for (const n of order) {
    const props = data2.get(n) ?? new Map();
    const shapeProp = props.get('Shape');
    const file = shapeProp?.node?.attrs.file;
    const brep = file && files[file] && /\.brep?$|\.brp$/i.test(file) ? strFromU8(files[file]) : null;
    const map = options.native === false ? null : FCSTD_TYPES[objectTypes.get(n)];
    const nativeProps = map?.props(props) ?? null;
    const label = str(props.get('Label')) ?? n;
    const placement = placementOf(props.get('Placement'));
    plan.set(n, { name: n, label, map: nativeProps ? map : null, nativeProps, brep, placement });
  }
  // A parametric object stays parametric only when everything it links to is imported.
  for (let changed = true; changed;) {
    changed = false;
    for (const p of plan.values()) {
      if (!p.map?.links) continue;
      if (linkTargets(p.nativeProps).some((t) => { const q = plan.get(t); return !q || (!q.map && !q.brep); })) { p.map = null; changed = true; }
    }
  }
  const made = new Map();
  const names = [];
  for (const p of plan.values()) {
    if (!p.map && !p.brep) continue;
    const view = { ...(views.get(p.name) ?? {}) };
    let obj;
    if (p.map) {
      const props = { ...p.nativeProps };
      for (const k of ['Base', 'Tool', 'Shapes']) delete props[k];
      if (p.map.placement !== false && p.placement) props.Placement = p.placement;
      obj = doc.addObject(p.map.type, { name: p.name, label: p.label, props, view });
    } else {
      // The stored shape already sits where the object is (its placement is in the shape).
      obj = doc.addObject('part.feature', { name: p.name, label: p.label, props: { Brep: p.brep, Source: String(name ?? '').split(/[\\/]/).pop() }, view });
    }
    made.set(p.name, obj.name);
    names.push(obj.name);
  }
  // Links, renamed to the new objects' names.
  for (const p of plan.values()) {
    if (!p.map?.links || !made.has(p.name)) continue;
    const to = (n) => made.get(n) ?? null;
    const np = p.nativeProps;
    if (np.Base && 'Tool' in np) { doc.setProp(made.get(p.name), 'Base', to(np.Base)); doc.setProp(made.get(p.name), 'Tool', to(np.Tool)); }
    else if (np.Base) doc.setProp(made.get(p.name), 'Base', to(np.Base));
    if (np.Shapes) doc.setProp(made.get(p.name), 'Shapes', np.Shapes.map(to).filter(Boolean));
  }
  return names;
}

// ───────────────────────── FCStd: writing

const pad = (n) => ' '.repeat(n);
function propertyXml(indent, name, type, inner) {
  return `${pad(indent)}<Property name="${encodeXml(name)}" type="${type}">\n${pad(indent + 4)}${inner}\n${pad(indent)}</Property>\n`;
}

/** Writes an FCStd document (zip bytes) of the objects with shapes (every one when none is named). */
export function exportFcstd(names, { doc, R, options = {} }) {
  let list = (names?.length ? names : doc.list().map((o) => o.name)).filter((n) => doc.results.get(n)?.shape);
  if (options.visibleOnly) list = list.filter((n) => doc.get(n)?.view?.Visibility !== false);
  if (!list.length) throw formatError('format.nothing', 'nothing to export: no object with a shape');
  const files = {};
  const used = new Set();
  const items = list.map((n, i) => {
    const obj = doc.get(n);
    let xmlName = n;
    for (let k = 1; used.has(xmlName); k++) xmlName = `${n}${String(k).padStart(3, '0')}`;
    used.add(xmlName);
    const file = i === 0 ? 'PartShape.brp' : `PartShape${i}.brp`;
    files[file] = strToU8(brepText(R, doc.results.get(n).shape));
    return { obj, xmlName, file };
  });
  const label = doc.label ?? doc.name ?? 'Unnamed';
  let xml = `<?xml version='1.0' encoding='utf-8'?>\n<!--\n MyOpenCAD document\n-->\n`;
  xml += `<Document SchemaVersion="4" ProgramVersion="MyOpenCAD" FileVersion="1">\n`;
  xml += `    <Properties Count="3" TransientCount="0">\n`;
  xml += propertyXml(8, 'Comment', 'App::PropertyString', `<String value="${encodeXml(doc.meta?.comment ?? '')}"/>`);
  xml += propertyXml(8, 'Label', 'App::PropertyString', `<String value="${encodeXml(label)}"/>`);
  xml += propertyXml(8, 'Uid', 'App::PropertyUUID', `<Uuid value="${encodeXml(uuidOf(doc.meta?.uid))}"/>`);
  xml += `    </Properties>\n`;
  xml += `    <Objects Count="${items.length}" Dependencies="1">\n`;
  for (const it of items) xml += `        <ObjectDeps Name="${encodeXml(it.xmlName)}" Count="0"/>\n`;
  items.forEach((it, i) => { xml += `        <Object type="Part::Feature" name="${encodeXml(it.xmlName)}" id="${i + 1}" Touched="0"/>\n`; });
  xml += `    </Objects>\n`;
  xml += `    <ObjectData Count="${items.length}">\n`;
  for (const it of items) {
    xml += `        <Object name="${encodeXml(it.xmlName)}">\n            <Properties Count="5" TransientCount="0">\n`;
    xml += propertyXml(16, 'Label', 'App::PropertyString', `<String value="${encodeXml(it.obj.label ?? it.xmlName)}"/>`);
    xml += propertyXml(16, 'Label2', 'App::PropertyString', '<String value=""/>');
    xml += propertyXml(16, 'Placement', 'App::PropertyPlacement', '<PropertyPlacement Px="0" Py="0" Pz="0" Q0="0" Q1="0" Q2="0" Q3="1" A="0" Ox="0" Oy="0" Oz="1"/>');
    xml += propertyXml(16, 'Shape', 'Part::PropertyPartShape', `<Part file="${it.file}"/>`);
    xml += propertyXml(16, 'Visibility', 'App::PropertyBool', `<Bool value="${it.obj.view?.Visibility === false ? 'false' : 'true'}"/>`);
    xml += `            </Properties>\n        </Object>\n`;
  }
  xml += `    </ObjectData>\n</Document>\n`;

  let gui = `<?xml version='1.0' encoding='utf-8'?>\n<Document SchemaVersion="1" HasExpansion="1">\n    <ViewProviderData Count="${items.length}">\n`;
  for (const it of items) {
    const v = it.obj.view ?? {};
    gui += `        <ViewProvider name="${encodeXml(it.xmlName)}" expanded="0">\n            <Properties Count="4" TransientCount="0">\n`;
    gui += propertyXml(16, 'DisplayMode', 'App::PropertyEnumeration', '<Integer value="0"/>');
    gui += propertyXml(16, 'ShapeColor', 'App::PropertyColor', `<PropertyColor value="${packColor(v.ShapeColor)}"/>`);
    gui += propertyXml(16, 'Transparency', 'App::PropertyPercent', `<Integer value="${Math.round(Number(v.Transparency) || 0)}"/>`);
    gui += propertyXml(16, 'Visibility', 'App::PropertyBool', `<Bool value="${v.Visibility === false ? 'false' : 'true'}"/>`);
    gui += `            </Properties>\n        </ViewProvider>\n`;
  }
  gui += `    </ViewProviderData>\n    <Camera settings=""/>\n</Document>\n`;
  return zipSync({ 'Document.xml': strToU8(xml), 'GuiDocument.xml': strToU8(gui), ...files }, { level: 6 });
}

/** A UUID text from the document's id (any text → a stable 8-4-4-4-12 hex form). */
function uuidOf(text) {
  let h = 2166136261 >>> 0; const hex = [];
  const s = String(text ?? 'myopencad');
  for (let k = 0; k < 4; k++) { for (const ch of s + k) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } hex.push(h.toString(16).padStart(8, '0')); }
  const x = hex.join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

defineFormat('fcstd', {
  ext: ['fcstd'], ko: 'FCStd 문서', en: 'FCStd document', binary: true, kind: 'document', mime: 'application/zip',
  import: async (data, ctx) => importFcstd(data, ctx),
  export: async (names, ctx) => exportFcstd(names, ctx),
});

export const CAD_FORMATS_LOADED = true;
