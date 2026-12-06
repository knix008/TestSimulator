// Colour per face: an object's view property FaceColors ({ "Face3": "#d4282f", … }) turned into per-vertex colours
// of its tessellation (the other faces keep the object's own colour).

const rgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Per-vertex colours of a tessellated shape with some faces coloured, or null when no face colour applies. */
export function faceColorArray(tess, faceColors, baseColor) {
  const entries = Object.entries(faceColors ?? {});
  if (!entries.length || !tess?.mesh?.faceGroups?.length) return null;
  const base = rgb(baseColor) ?? [0.8, 0.8, 0.83];
  const byIndex = new Map();
  for (const [key, hex] of entries) { const m = /^Face(\d+)$/.exec(key); const c = rgb(hex); if (m && c) byIndex.set(Number(m[1]) - 1, c); }
  if (!byIndex.size) return null;
  const { vertices, triangles, faceGroups } = tess.mesh;
  const colors = new Float32Array(vertices.length);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = base[0]; colors[i + 1] = base[1]; colors[i + 2] = base[2]; }
  for (const g of faceGroups) {
    const index = tess.faceIndex?.get(g.faceId) ?? g.faceId;
    const c = byIndex.get(index);
    if (!c) continue;
    for (let t = g.start; t < g.start + g.count; t++) { const v = triangles[t] * 3; colors[v] = c[0]; colors[v + 1] = c[1]; colors[v + 2] = c[2]; }
  }
  return colors;
}
