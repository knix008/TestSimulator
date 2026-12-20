// What a drawing holds beside its strokes: how its materials draw, groups of layers, locks, and the masks that show a layer only where others are.
import { LAYER_LOOK } from './gpencillook.js';
import { getMaterial } from './doc.js';
import { v3 } from './mesh.js';

// ─────────────── materials
/** How a material draws strokes (`mat.gp`), and what it is without saying so. */
export const GP_STYLE = {
  showStroke: { def: true }, color: { def: [0, 0, 0], color: true }, alpha: { def: 1, min: 0, max: 1, step: 0.05 },
  ...LAYER_LOOK,
  showFill: { def: false }, fillColor: { def: [0.212, 0.212, 0.212], color: true }, fillAlpha: { def: 1, min: 0, max: 1, step: 0.05 },
  strokeHoldout: { def: false }, fillHoldout: { def: false },
  hide: { def: false }, lock: { def: false }, ghost: { def: false }, pass: { def: 0, min: 0, max: 32767, step: 1, int: true },
};
/** Everything a material says of strokes; null for none. */
export function materialStyle(mat) {
  if (!mat) return null;
  const own = mat.gp ?? {};
  const out = { id: mat.id, name: mat.name };
  for (const [k, p] of Object.entries(GP_STYLE)) out[k] = own[k] ?? p.def;
  if (!mat.gp) { out.color = mat.baseColor ?? out.color; out.alpha = mat.alpha ?? 1; }
  return out;
}
/** The material of a slot. A drawing without that slot is drawn with none. */
export const slotMaterial = (doc, obj, slot) => (slot == null ? null : getMaterial(doc, (obj.materials ?? [])[slot]));
/** The style a material keeps, made when it had none. */
export function ownStyle(mat) {
  if (!mat.gp) mat.gp = { color: [...(mat.baseColor ?? [0, 0, 0])], alpha: mat.alpha ?? 1 };
  return mat.gp;
}

// ─────────────── groups of layers
export const GROUP_COLORS = ['NONE', 'COLOR1', 'COLOR2', 'COLOR3', 'COLOR4', 'COLOR5', 'COLOR6', 'COLOR7', 'COLOR8'];
export const groupNamed = (data, name) => (data.layerGroups ?? []).find((g) => g.name === name) ?? null;
/** The groups something lies in, the nearest first. */
export function groupsAbove(data, node) {
  const out = [];
  for (let g = groupNamed(data, node.group ?? node.parent); g && !out.includes(g); g = groupNamed(data, g.parent)) out.push(g);
  return out;
}
export const layerHidden = (data, layer) => Boolean(layer.hide) || groupsAbove(data, layer).some((g) => g.hide);
export const layerLocked = (data, layer) => Boolean(layer.lock) || groupsAbove(data, layer).some((g) => g.lock);
/** Layers that may be drawn on and changed. */
export const layerOpen = (data, layer) => !layerHidden(data, layer) && !layerLocked(data, layer);
/** A name nothing else in the drawing has. */
export function freeName(data, wanted) {
  const taken = new Set([...data.layers.map((l) => l.name), ...(data.layerGroups ?? []).map((g) => g.name)]);
  if (!taken.has(wanted)) return wanted;
  const base = wanted.replace(/\.\d{3}$/, '');
  for (let n = 1; ; n++) { const name = `${base}.${String(n).padStart(3, '0')}`; if (!taken.has(name)) return name; }
}
/** What lies in a group straight away, or at the top with none: layers from the top of the pile down, groups among them by their highest layer. */
export function layerTree(data, parent = '') {
  const groups = (data.layerGroups ?? []).filter((g) => (g.parent ?? '') === parent && (parent || !g.parent || groupNamed(data, g.parent)));
  const height = (g) => Math.max(g.at ?? -1, ...data.layers.map((l, i) => (groupsAbove(data, l).includes(g) ? i : -1)));
  const rows = [...data.layers.map((layer, i) => ({ layer, index: i, at: i })).filter((r) => (r.layer.group && groupNamed(data, r.layer.group) ? r.layer.group : '') === parent), ...groups.map((group) => ({ group, at: height(group) + 0.5 }))];
  return rows.sort((a, b) => b.at - a.at);
}
/** A new name for a layer or a group, taken over by all that speak of it. */
export function renameNode(data, node, name) {
  const was = node.name;
  if (!name || name === was) return was;
  const next = freeName({ layers: data.layers.filter((l) => l !== node), layerGroups: (data.layerGroups ?? []).filter((g) => g !== node) }, name);
  node.name = next;
  const isGroup = (data.layerGroups ?? []).includes(node);
  for (const l of data.layers) { if (isGroup && l.group === was) l.group = next; for (const m of l.masks ?? []) if (!isGroup && m.layer === was) m.layer = next; }
  if (isGroup) for (const g of data.layerGroups) if (g.parent === was) g.parent = next;
  for (const m of data.modifiers ?? []) if (m.layer === was) m.layer = next;
  return next;
}

// ─────────────── masks
const planeThrough = (eye, a, b) => (eye.eye ? (() => { const n = v3.cross(v3.sub(a, eye.eye), v3.sub(b, eye.eye)); return { n, d: v3.dot(n, eye.eye) }; })() : (() => { const n = v3.cross(v3.sub(b, a), eye.way); return { n, d: v3.dot(n, a) }; })());
/** A convex piece cut by a plane: [what lies on its side, what lies beyond]. Corners are { p, uv }. */
function cut(piece, { n, d }) {
  const far = piece.map((c) => v3.dot(n, c.p) - d);
  const eps = 1e-9 * (Math.abs(d) + v3.len(n));
  if (far.every((x) => x >= -eps)) return [piece, null];
  if (far.every((x) => x <= eps)) return [null, piece];
  const [inside, outside] = [[], []];
  piece.forEach((c, i) => {
    const j = (i + 1) % piece.length;
    if (far[i] >= 0) inside.push(c);
    if (far[i] <= 0) outside.push(c);
    if ((far[i] > 0 && far[j] < 0) || (far[i] < 0 && far[j] > 0)) {
      const t = far[i] / (far[i] - far[j]);
      const mix = (a, b) => a.map((x, k) => x + (b[k] - x) * t);
      const at = { p: mix(c.p, piece[j].p), ...(c.uv ? { uv: mix(c.uv, piece[j].uv) } : {}) };
      inside.push(at);
      outside.push(at);
    }
  });
  return [inside.length > 2 ? inside : null, outside.length > 2 ? outside : null];
}
/** Where a place is seen, for boxes to compare. */
const seenAt = (eye, p) => {
  if (!eye.eye) return [v3.dot(p, eye.right), v3.dot(p, eye.up)];
  const r = v3.sub(p, eye.eye);
  const z = Math.max(1e-6, -v3.dot(r, eye.back));
  return [v3.dot(r, eye.right) / z, v3.dot(r, eye.up) / z];
};
const boxOf = (eye, points) => { const at = points.map((p) => seenAt(eye, p)); return [Math.min(...at.map((a) => a[0])), Math.min(...at.map((a) => a[1])), Math.max(...at.map((a) => a[0])), Math.max(...at.map((a) => a[1]))]; };
const apart = (a, b) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];

/** The shape of pieces as something to mask with: triangles with the planes that bound them, as seen by `eye`. */
export function maskShape(pieces, eye) {
  const out = [];
  for (const mesh of pieces) for (const f of mesh.faces) for (let k = 1; k + 1 < f.length; k++) {
    let t = [mesh.verts[f[0]], mesh.verts[f[k]], mesh.verts[f[k + 1]]];
    let planes = [0, 1, 2].map((i) => planeThrough(eye, t[i], t[(i + 1) % 3]));
    const side = v3.dot(planes[0].n, t[2]) - planes[0].d;
    if (Math.abs(side) < 1e-14) continue;
    if (side < 0) { t = [t[0], t[2], t[1]]; planes = [0, 1, 2].map((i) => planeThrough(eye, t[i], t[(i + 1) % 3])); }
    out.push({ planes, box: boxOf(eye, t) });
  }
  return out;
}
/** Only what of a mesh is seen through `shape`, or with `away` only what is not. Corner places of pictures go along. */
export function maskMesh(mesh, shape, eye, away = false) {
  const [verts, faces, uvs, order] = [[], [], [], mesh.order ? [] : null];
  mesh.faces.forEach((f, fi) => {
    for (let k = 1; k + 1 < f.length; k++) {
      const corners = [0, k, k + 1].map((i) => ({ p: mesh.verts[f[i]], ...(mesh.uvs?.[fi] ? { uv: mesh.uvs[fi][i] } : {}) }));
      const box = boxOf(eye, corners.map((c) => c.p));
      let rest = [corners];
      const seen = [];
      for (const tri of shape) {
        if (apart(box, tri.box) || !rest.length) continue;
        const next = [];
        for (const piece of rest) {
          let left = piece;
          for (const plane of tri.planes) { const [inside, outside] = cut(left, plane); if (outside) next.push(outside); left = inside; if (!left) break; }
          if (left) seen.push(left);
        }
        rest = next;
      }
      for (const piece of away ? rest : seen) {
        const base = verts.length;
        for (const c of piece) { verts.push([...c.p]); order?.push(mesh.order[f[0]]); }
        faces.push(piece.map((_, i) => base + i));
        if (mesh.uvs) uvs.push(piece.map((c) => c.uv ?? [0, 0]));
      }
    }
  });
  return { ...mesh, verts, faces, ...(mesh.uvs ? { uvs } : {}), ...(order ? { order } : {}) };
}
/** The eye when nobody looks: straight at the plane a drawing lies in. */
export function eyeOnto(normal) {
  const n = v3.norm(normal);
  const right = v3.norm(Math.abs(n[2]) < 0.9 ? v3.cross([0, 0, 1], n) : v3.cross([0, 1, 0], n));
  return { way: n, right, up: v3.cross(n, right), back: n };
}

// ─────────────── what a drawing speaks of outside itself
const PICTURES = ['strokeImage', 'fillImage'];
const OTHERS = ['object', 'material', 'outlineMaterial', 'auxiliaryTarget', 'sourceObject', 'lightObject', 'camera'];
/** The pictures drawings and their materials show. */
export const drawnImages = (objects, materials) => [...objects.flatMap((o) => (o.type === 'GPENCIL' ? o.data.layers : [])), ...materials.map((m) => m.gp).filter(Boolean)].flatMap((x) => PICTURES.map((k) => x[k])).filter(Boolean);
/** Names everything by its new id, once it has been taken into another document. */
export function remapPictures(look, remap) { for (const k of PICTURES) if (remap.has(look?.[k])) look[k] = remap.get(look[k]); }
export function remapDrawing(obj, remap) {
  if (obj.type !== 'GPENCIL') return;
  for (const l of obj.data.layers) remapPictures(l, remap);
  for (const m of obj.data.modifiers ?? []) for (const k of OTHERS) if (typeof m[k] === 'string' && k in m) m[k] = remap.get(m[k]) ?? null;
}
/** Every stroke's slot by a new number: to(old) → new. */
export function mapSlots(data, to) {
  for (const l of data.layers) for (const s of l.strokes) if (s.material != null) s.material = to(s.material);
  if (data.activeMaterial != null) data.activeMaterial = to(data.activeMaterial);
}
/** The slots some stroke is drawn with. */
export const usedSlots = (data) => new Set(data.layers.flatMap((l) => l.strokes.map((s) => s.material)).filter((x) => x != null));
/** Materials its modifiers speak of, whether the object has them or not. */
export const drawnMaterials = (obj) => (obj.type === 'GPENCIL' ? (obj.data.modifiers ?? []).flatMap((m) => [m.material, m.outlineMaterial]) : []).filter((x) => typeof x === 'string');
