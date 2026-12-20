// Freestyle-style lines: silhouettes, creases and open borders are found on the real geometry, kept where the camera can see
// them and drawn over the finished image. So the lines stay crisp at any resolution, whatever the renderer drew.
import { Matrix3, Vector3 } from 'three';
import { GEOMETRY_TYPES, evaluatedMesh, isVisible, worldMatrix } from './doc.js';
import { edgeMap, faceNormal, v3 } from './mesh.js';
import { buildBVH, intersect } from './pathtracer.js';
import { buildViewMap } from './viewmap.js';
import { createStyleModifier, defaultLineStyle, defaultSelection, defaultViewMapSettings, lineSetStrokes } from './linestyle.js';
import { paintStrokes, strokesToSvg } from './strokepaint.js';
import { collectionTree, inCollections } from './viewlayers.js';

export const defaultFreestyle = () => ({ enabled: false, thickness: 1.5, color: [0, 0, 0], crease: 40, silhouette: true, border: true, creases: true, ...LINE_EFFECTS });

/** What changes a line along its length: thinner ends (a share of the line), dashes and gaps and a wobble in pixels, and how solid it is. */
export const LINE_EFFECTS = { taperStart: 0, taperEnd: 0, dash: 0, gap: 0, wobble: 0, wobbleSize: 20, opacity: 1 };
/** Another set of lines, drawn over the first with a look of its own. */
export const createLineSet = (name) => ({ name, show: true, thickness: 3, color: [0, 0, 0], crease: 40, silhouette: true, border: false, creases: false, ...LINE_EFFECTS });

/** Edges that meet end to end joined into lines: [{ points, closed }]. Where more than two meet, lines end. */
export function chainEdges(edges) {
  const key = (p) => p.map((x) => Math.round(x * 1e5)).join();
  const at = new Map();
  edges.forEach((e, i) => { for (const p of [e.a, e.b]) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
  const used = new Set();
  const out = [];
  const follow = (first, from) => {
    const points = [from];
    let k = key(from);
    for (let i = first; i != null && !used.has(i);) {
      used.add(i);
      const e = edges[i];
      const next = key(e.a) === k ? e.b : e.a;
      points.push(next);
      k = key(next);
      const meet = at.get(k);
      i = meet.length === 2 ? meet.find((x) => !used.has(x)) : null;
    }
    return points;
  };
  // From the ends first; what is left over are rings.
  for (const list of at.values()) if (list.length !== 2) for (const i of list) if (!used.has(i)) out.push({ points: follow(i, at.get(key(edges[i].a)) === list ? edges[i].a : edges[i].b), closed: false });
  edges.forEach((e, i) => { if (!used.has(i)) out.push({ points: follow(i, e.a), closed: true }); });
  return out;
}

/** Whether the camera sees a point, with nothing of the scene before it. */
const seer = (scene, bvh) => {
  const { camera } = scene;
  const at = camera.position;
  return (p) => {
    const d = v3.sub(p, at);
    const dist = v3.len(d);
    if (dist < 1e-6) return true;
    const dir = v3.mul(d, 1 / dist);
    // Stops a hair short of the edge's own faces.
    return !intersect(scene, bvh, at[0], at[1], at[2], dir[0], dir[1], dir[2], dist * 0.998, true);
  };
};

/** The lines the camera sees, as runs of points in the world: each line cut where something comes before it. */
export function visibleLines(scene, edges, { step = 0.1, bvh = buildBVH(scene.positions) } = {}) {
  const visible = seer(scene, bvh);
  const out = [];
  for (const { points } of chainEdges(edges)) {
    let run = [];
    const end = () => { if (run.length > 1) out.push(run); run = []; };
    for (let i = 0; i + 1 < points.length; i++) {
      const pieces = Math.max(1, Math.min(64, Math.ceil(v3.dist(points[i], points[i + 1]) / step)));
      for (let k = 0; k < pieces; k++) {
        const [a, b] = [v3.lerp(points[i], points[i + 1], k / pieces), v3.lerp(points[i], points[i + 1], (k + 1) / pieces)];
        if (!visible(v3.lerp(a, b, 0.5))) { end(); continue; }
        if (!run.length) run.push(a);
        run.push(b);
      }
    }
    end();
  }
  return out;
}

/** World-space feature edges: [{ a, b, kind }]. `eye` decides what is a silhouette. */
export function featureEdges(doc, eye, settings, frame = doc.frame) {
  const limit = Math.cos((settings.crease * Math.PI) / 180);
  const out = [];
  const p = new Vector3();
  const nv = new Vector3();
  for (const obj of doc.objects) {
    if (!GEOMETRY_TYPES.has(obj.type) || !isVisible(doc, obj) || obj.hideRender) continue;
    const mesh = evaluatedMesh(doc, obj, { frame, render: true });
    if (!mesh?.faces.length) continue;
    const m = worldMatrix(doc, obj);
    const nm = new Matrix3().getNormalMatrix(m);
    const world = mesh.verts.map((v) => { p.set(v[0], v[1], v[2]).applyMatrix4(m); return [p.x, p.y, p.z]; });
    const normals = mesh.faces.map((face) => { const n = faceNormal(mesh, face); nv.set(n[0], n[1], n[2]).applyMatrix3(nm).normalize(); return [nv.x, nv.y, nv.z]; });
    for (const e of edgeMap(mesh).values()) {
      const [a, b] = [world[e.a], world[e.b]];
      if (e.faces.length === 1) { if (settings.border) out.push({ a, b, kind: 'BORDER' }); continue; }
      if (e.faces.length !== 2) continue;
      const [n0, n1] = [normals[e.faces[0]], normals[e.faces[1]]];
      const toEye = v3.sub(eye, v3.lerp(a, b, 0.5));
      const facing = (v3.dot(n0, toEye) > 0) !== (v3.dot(n1, toEye) > 0);
      if (facing && settings.silhouette) out.push({ a, b, kind: 'SILHOUETTE' });
      else if (settings.creases && v3.dot(n0, n1) < limit) out.push({ a, b, kind: 'CREASE' });
    }
  }
  return out;
}

/** Projects a world point to pixel coordinates; null behind the camera. Matches the renderer's camera model. */
export function projectToImage(camera, width, height, p) {
  const d = v3.sub(p, camera.position);
  const z = v3.dot(d, camera.forward);
  const [a, b] = camera.shift ?? [0, 0];
  if (camera.kind === 'ORTHO') {
    const half = camera.orthoScale / 2;
    return [(((v3.dot(d, camera.right) - a) / half + 1) * width) / 2, ((1 - ((v3.dot(d, camera.up) - b) * (width / height)) / half) * height) / 2, z];
  }
  if (z <= 1e-4) return null;
  const sx = (v3.dot(d, camera.right) / z - a) / camera.tanHalf;
  const sy = ((v3.dot(d, camera.up) / z - b) * (width / height)) / camera.tanHalf;
  return [((sx + 1) * width) / 2, ((1 - sy) * height) / 2, z];
}

/**
 * The coverage of the lines over an image: Float32Array(width × height), 0…1. Edges are joined into lines, cut into short pieces, and each piece
 * is tested against the scene, so a line can go behind something halfway. Its effects (LINE_EFFECTS) run along the whole line, in pixels.
 */
export function lineCoverage(scene, edges, { thickness = 1.5, bvh = buildBVH(scene.positions), taperStart = 0, taperEnd = 0, dash = 0, gap = 0, wobble = 0, wobbleSize = 20 } = {}) {
  const { width, height, camera } = scene;
  const cover = new Float32Array(width * height);
  const visible = seer(scene, bvh);
  const stamp = (a, b, half) => {
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a[0], b[0]) - half - 1)), Math.min(width - 1, Math.ceil(Math.max(a[0], b[0]) + half + 1))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a[1], b[1]) - half - 1)), Math.min(height - 1, Math.ceil(Math.max(a[1], b[1]) + half + 1))];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len2 = dx * dx + dy * dy || 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
      const d = Math.hypot(a[0] + dx * t - px, a[1] + dy * t - py);
      const k = Math.max(0, Math.min(1, half + 0.5 - d));
      if (k > cover[y * width + x]) cover[y * width + x] = k;
    }
  };
  const dashed = dash > 0 && gap > 0;
  const size = Math.max(1, dashed ? Math.min(6, dash / 2, gap / 2) : wobble > 0 ? Math.min(6, wobbleSize / 4) : 6);
  for (const { points, closed } of chainEdges(edges)) {
    const flat = points.map((p) => projectToImage(camera, width, height, p));
    const lengths = flat.map((q, i) => (i && q && flat[i - 1] ? Math.hypot(q[0] - flat[i - 1][0], q[1] - flat[i - 1][1]) : 0));
    const total = lengths.reduce((a, b) => a + b, 0) || 1;
    // A wave of three lengths that share no period looks drawn by hand; a ring's ends meet because it fades out there.
    const shift = (s) => (wobble > 0 ? wobble * (Math.sin((s / wobbleSize) * 2 * Math.PI) + 0.6 * Math.sin((s / wobbleSize) * 3.7 + 1) + 0.4 * Math.sin((s / wobbleSize) * 9.1 + 2)) * 0.5 * (closed ? Math.min(1, s / wobbleSize, (total - s) / wobbleSize) : 1) : 0);
    const wide = (s) => thickness * Math.min(1, !closed && taperStart > 0 ? s / total / taperStart : 1, !closed && taperEnd > 0 ? (1 - s / total) / taperEnd : 1);
    let s = 0;
    for (let i = 1; i < points.length; i++) {
      const [a, b, pa, pb] = [points[i - 1], points[i], flat[i - 1], flat[i]];
      const pixels = lengths[i];
      if (!pa || !pb) continue;
      const pieces = Math.max(1, Math.min(2048, Math.ceil(pixels / size)));
      const off = [(pb[1] - pa[1]) / (pixels || 1), (pa[0] - pb[0]) / (pixels || 1)];
      for (let k = 0; k < pieces; k++) {
        const [t0, t1] = [k / pieces, (k + 1) / pieces];
        const [s0, s1] = [s + pixels * t0, s + pixels * t1];
        const half = wide((s0 + s1) / 2) / 2;
        if (half < 0.05 || (dashed && ((s0 + s1) / 2) % (dash + gap) > dash) || !visible(v3.lerp(a, b, (t0 + t1) / 2))) continue;
        const [q0, q1] = [projectToImage(camera, width, height, v3.lerp(a, b, t0)), projectToImage(camera, width, height, v3.lerp(a, b, t1))];
        if (!q0 || !q1) continue;
        const [w0, w1] = [shift(s0), shift(s1)];
        stamp([q0[0] + off[0] * w0, q0[1] + off[1] * w0], [q1[0] + off[0] * w1, q1[1] + off[1] * w1], half);
      }
      s += pixels;
    }
  }
  return cover;
}

/** What lines are drawn by besides the plain ones above: line sets with styles, or style modules, and how the view map is made. */
export const freestyleOptions = () => ({ baseLines: true, mode: 'EDITOR', modules: [], asPass: false, activeSet: 0, viewMap: defaultViewMapSettings() });
/** A line set that chooses its lines by visibility, type, collection, marks and the picture's border, with a line style of its own. */
export const createStyledSet = (name) => ({ name, show: true, ...defaultSelection(), style: defaultLineStyle(`${name} Style`) });

/** The style of the active line set; null when there is none (a plain set has no style). */
export function activeLineStyle(doc) {
  const f = doc.render?.freestyle;
  return f?.sets?.[Math.min(f.activeSet ?? 0, f.sets.length - 1)]?.style ?? null;
}

/** A plain set of lines as one with a style that looks as close as it can. */
export function styledFromPlain(set) {
  const out = createStyledSet(set.name);
  out.show = set.show;
  out.types = [['silhouette', 'SILHOUETTE'], ['border', 'BORDER'], ['creases', 'CREASE']].filter(([k]) => set[k]).map(([, type]) => type);
  Object.assign(out.style, { color: [...set.color], alpha: set.opacity ?? 1, thickness: set.thickness, caps: 'ROUND' });
  if (set.dash > 0 && set.gap > 0) Object.assign(out.style, { useDashes: true, dash1: set.dash, gap1: set.gap });
  if (set.wobble > 0) out.style.geometryModifiers.push({ ...createStyleModifier('geometry', 'SPATIAL_NOISE'), amplitude: set.wobble, scale: set.wobbleSize });
  if (set.taperStart > 0 || set.taperEnd > 0) out.style.thicknessModifiers.push({ ...createStyleModifier('thickness', 'ALONG_STROKE'), blend: 'MULTIPLY', mapping: 'CURVE', curve: `0,${set.taperStart > 0 ? 0 : 1} ${Math.max(0.01, set.taperStart)},1 ${Math.min(0.99, 1 - set.taperEnd)},1 1,${set.taperEnd > 0 ? 0 : 1}` });
  return out;
}

/** The objects in a collection and in those below it, as a set of ids. */
export function collectionMembers(doc, id) {
  const inside = collectionTree(doc, id);
  return new Set(doc.objects.filter((o) => inCollections(o, inside)).map((o) => o.id));
}

let moduleRunner = null;
/** How style modules are run: freestyle-py.js gives it, so that drawing lines does not need the interpreter. */
export const setModuleRunner = (fn) => { moduleRunner = fn; };

/** The view map of a document as its settings ask for it, with curvature only where something reads it. */
export function viewMapFor(doc, scene, settings = doc.render.freestyle) {
  const v = { ...defaultViewMapSettings(), ...settings.viewMap };
  const uses = settings.mode === 'SCRIPT' || (settings.sets ?? []).some((s) => ['colorModifiers', 'alphaModifiers', 'thicknessModifiers'].some((k) => s.style?.[k]?.some((m) => m.type === 'CURVATURE_3D' && m.show !== false)));
  return buildViewMap(doc, scene, { frame: doc.frame, crease: 180 - v.creaseAngle, smoothness: v.faceSmoothness, suggestive: v.suggestiveContours, ridges: v.ridgesValleys, curvatures: uses, materialBoundaries: v.materialBoundaries || (settings.sets ?? []).some((s) => s.style && (s.types?.includes('MATERIAL_BOUNDARY') || s.style.splitMaterial)), sphereRadius: v.sphereRadius, krEpsilon: v.krEpsilon, culling: v.culling });
}

/** The strokes of every line set with a style, or of the style modules: [{ name, index, strokes }]. */
export function freestyleStrokes(doc, scene, settings = doc.render.freestyle) {
  const script = settings.mode === 'SCRIPT';
  const sets = script ? [] : (settings.sets ?? []).map((set, index) => ({ set, index })).filter(({ set }) => set.style && set.show !== false);
  const modules = script ? (settings.modules ?? []).filter((m) => m.use !== false) : [];
  // A panorama bends straight edges, so none are drawn there.
  if ((!sets.length && !modules.length) || scene.camera.pano) return [];
  const map = viewMapFor(doc, scene, settings);
  if (script) {
    if (!moduleRunner) throw new Error('Style modules need freestyle-py.js');
    return moduleRunner(doc, map, modules);
  }
  const ctx = {
    map, seed: doc.render.seed ?? 0,
    members: (id) => collectionMembers(doc, id),
    locate: (id) => { const obj = doc.objects.find((o) => o.id === id); if (!obj) return null; const m = worldMatrix(doc, obj).elements; return map.view.toCamera([m[12], m[13], m[14]]); },
  };
  return sets.map(({ set, index }) => ({ name: set.name, index, strokes: lineSetStrokes(set, ctx) }));
}

/** Every line of a document as an SVG picture: the plain ones too, as the style that looks most like them. */
export function freestyleSvg(doc, scene, settings = doc.render.freestyle, { troubles = null } = {}) {
  let wanted = settings;
  if (settings.mode !== 'SCRIPT') {
    const plain = { ...defaultFreestyle(), ...settings, name: 'Lines', show: true, style: undefined };
    const sets = [...(settings.baseLines === false ? [] : [plain]), ...(settings.sets ?? [])];
    // With plain lines alone, creases are told by their own angle.
    const viewMap = sets.some((s) => s.style) ? settings.viewMap : { ...defaultViewMapSettings(), ...settings.viewMap, creaseAngle: 180 - (sets[0]?.crease ?? 40) };
    wanted = { ...settings, viewMap, sets: sets.map((s) => (s.style ? s : styledFromPlain(s))) };
  }
  const layers = freestyleStrokes(doc, scene, wanted);
  if (troubles) for (const { name, error } of layers) if (error) troubles.push(`${name}: ${error}`);
  return strokesToSvg(layers, scene.width, scene.height, { title: doc.name ?? '' });
}

/** Lines over a linear image; returns a new image. `images` are for textures in line styles, `troubles` collects what went wrong in style modules. */
export function drawFreestyle(doc, scene, image, settings = doc.render.freestyle, { images = {}, troubles = null } = {}) {
  if (!settings?.enabled || scene.camera.pano) return image;
  const data = image.data.slice();
  const target = { ...image, data };
  const script = settings.mode === 'SCRIPT';
  const plain = script ? [] : [...(settings.baseLines === false ? [] : [settings]), ...(settings.sets ?? []).filter((x) => x.show !== false && !x.style)];
  const styled = freestyleStrokes(doc, scene, settings);
  if (troubles) for (const { name, error } of styled) if (error) troubles.push(`${name}: ${error}`);
  const bvh = plain.length ? buildBVH(scene.positions) : null;
  const drawPlain = (set) => {
    const cover = lineCoverage(scene, featureEdges(doc, scene.camera.position, set), { ...set, bvh });
    for (let i = 0; i < cover.length; i++) {
      const k = cover[i] * (set.opacity ?? 1);
      if (!k) continue;
      for (let c = 0; c < 3; c++) data[i * 4 + c] += (set.color[c] - data[i * 4 + c]) * k;
      data[i * 4 + 3] = Math.max(data[i * 4 + 3], k);
    }
  };
  if (script) for (const { strokes } of styled) paintStrokes(target, strokes, { images, frame: doc.frame });
  else {
    if (settings.baseLines !== false) drawPlain(settings);
    (settings.sets ?? []).forEach((set, index) => {
      if (set.show === false) return;
      if (!set.style) drawPlain(set); else paintStrokes(target, styled.find((x) => x.index === index)?.strokes ?? [], { images, frame: doc.frame });
    });
  }
  return target;
}

/** The lines alone, over nothing: a picture of their own for the compositor. */
export const freestylePass = (doc, scene, { width, height }, options) => drawFreestyle(doc, scene, { width, height, data: new Float32Array(width * height * 4) }, doc.render.freestyle, options);
