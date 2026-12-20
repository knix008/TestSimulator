// What colour and weight painting writes to: the colours of a mesh (on its vertices or on its face corners), the weights of its groups, how
// weights blend, and which vertices and faces may be painted at all.
import { renderColorName } from './attributes.js';
import { modeOfDoc, modeValue } from './brushes.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** The vertices and faces a paint mode may change: { verts, faces } as sets, or null when nothing is held back. */
export function paintable(doc, mesh, mode = modeOfDoc(doc)) {
  if (!mode || mode === 'SCULPT') return null;
  if (modeValue(doc, mode, 'faceMask')) { const faces = new Set(mesh.selF ?? []); return { verts: new Set([...faces].flatMap((f) => mesh.faces[f] ?? [])), faces, byFace: true }; }
  if (modeValue(doc, mode, 'vertMask') && mode !== 'IMAGE') { const verts = new Set(mesh.selV ?? []); return { verts, faces: new Set(mesh.faces.flatMap((face, f) => (face.every((v) => verts.has(v)) ? [f] : []))), byFace: false }; }
  return null;
}

/** The colours being painted, one for each vertex or each face corner: { values, corners, vert, floats, store(values) }. Made when the mesh has none. */
export function colorsOf(mesh, make = true) {
  const own = mesh.colors ? mesh.colorName ?? 'Color' : null;
  const named = mesh.activeColor && mesh.activeColor !== own ? mesh.attributes?.[mesh.activeColor] : null;
  const a = named && /COLOR$/.test(named.type) ? named : mesh.colors ? null : mesh.attributes?.[renderColorName(mesh)] ?? null;
  if (a && /COLOR$/.test(a.type)) return { values: a.values, corners: a.domain === 'CORNER', floats: a.type === 'FLOAT_COLOR', bytes: a.type === 'BYTE_COLOR', vert: a.domain === 'CORNER' ? mesh.faces.flat() : null, store: (values) => { a.values = values; } };
  if (!mesh.colors && !make) return null;
  mesh.colors ??= mesh.verts.map(() => [1, 1, 1]);
  return { values: mesh.colors, corners: false, floats: true, vert: null, store: (values) => { mesh.colors = values; } };
}

const WEIGHT = {
  MIX: (d, s, k) => d + (s - d) * k, ADD: (d, s, k) => d + s * k, SUB: (d, s, k) => d - s * k, MUL: (d, s, k) => d + (d * s - d) * k, BLUR: (d, s, k) => d + (s - d) * k,
  LIGHTEN: (d, s, k) => (d >= s ? d : d + (s - d) * k), DARKEN: (d, s, k) => (d <= s ? d : d + (s - d) * k),
  COLORDODGE: (d, s, k) => d + ((d <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, d / (1 - s))) - d) * k, DIFFERENCE: (d, s, k) => d + (Math.abs(d - s) - d) * k,
  SCREEN: (d, s, k) => d + (1 - (1 - d) * (1 - s) - d) * k, HARDLIGHT: (d, s, k) => d + ((s > 0.5 ? 1 - 2 * (1 - s) * (1 - d) : 2 * d * s) - d) * k,
  OVERLAY: (d, s, k) => d + ((d > 0.5 ? 1 - 2 * (1 - d) * (1 - s) : 2 * d * s) - d) * k, SOFTLIGHT: (d, s, k) => d + ((1 - d) * s * d + d * (1 - (1 - d) * (1 - s)) - d) * k,
  EXCLUSION: (d, s, k) => d + (0.5 - 2 * (d - 0.5) * (s - 0.5) - d) * k, LUMINOSITY: (d, s, k) => d + (s - d) * k,
};
export const WEIGHT_BLENDS = ['MIX', 'DARKEN', 'MUL', 'LIGHTEN', 'SCREEN', 'COLORDODGE', 'ADD', 'OVERLAY', 'SOFTLIGHT', 'HARDLIGHT', 'DIFFERENCE', 'EXCLUSION', 'SUB', 'LUMINOSITY'];
/** A weight painted over another, `k` from 0 to 1. */
export const blendWeight = (under, paint, k, mode = 'MIX') => clamp01((WEIGHT[mode] ?? WEIGHT.MIX)(under, paint, k));
