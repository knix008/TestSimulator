// The UV maps of a mesh: mesh.uvLayers = [{ name, uvs }] and mesh.uvActive say which there are; the active one's values live in mesh.uvs. A mesh
// without a list has one map, 'UVMap', or none.
export const MAX_UV_MAPS = 8;
const DEFAULT = 'UVMap';

export const uvMapsOf = (mesh) => (mesh.uvLayers?.length ? mesh.uvLayers.map((l) => l.name) : mesh.uvs ? [DEFAULT] : []);
const activeAt = (mesh) => Math.min(mesh.uvActive ?? 0, (mesh.uvLayers?.length ?? 1) - 1);
export const activeUVName = (mesh) => uvMapsOf(mesh)[activeAt(mesh)] ?? null;
/** The values of a map by name (the active one without a name), or null. */
export function uvsOf(mesh, name = null) {
  if (!name || name === activeUVName(mesh)) return mesh.uvs ?? null;
  return mesh.uvLayers?.find((l) => l.name === name)?.uvs ?? null;
}
/** The name of the map renders use. */
export const renderedUVName = (mesh) => (uvMapsOf(mesh).includes(mesh.uvRender) ? mesh.uvRender : uvMapsOf(mesh)[0] ?? null);

const tidy = (mesh) => {
  if (mesh.uvLayers?.length === 1 && mesh.uvLayers[0].name === DEFAULT) { delete mesh.uvLayers; delete mesh.uvActive; }
  if (!mesh.uvLayers?.length) { delete mesh.uvLayers; delete mesh.uvActive; }
  if (mesh.uvRender && !uvMapsOf(mesh).includes(mesh.uvRender)) delete mesh.uvRender;
};
function freeName(mesh, want) {
  const held = new Set([...uvMapsOf(mesh), ...Object.keys(mesh.attributes ?? {})]);
  const name = want?.trim() || DEFAULT;
  if (!held.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!held.has(c)) return c; }
}

/** A face without a map over the whole of it: a square, or a regular polygon. */
export const plainUVs = (faces) => faces.map((f) => (f.length === 4 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : f.length === 3 ? [[0, 0], [1, 0], [0.5, 1]] : f.map((_, i) => { const a = (i / f.length) * Math.PI * 2; return [0.5 + Math.sin(a) / 2, 0.5 + Math.cos(a) / 2]; })));

/** A new map like the active one (faces spread over the whole picture when it is the first), active from then on. Returns its name, or null when full. */
export function addUVMap(mesh, name = '') {
  if (uvMapsOf(mesh).length >= MAX_UV_MAPS) return null;
  const own = freeName(mesh, name);
  if (!mesh.uvs && !mesh.uvLayers?.length) { mesh.uvs = plainUVs(mesh.faces); if (own !== DEFAULT) { mesh.uvLayers = [{ name: own, uvs: null }]; mesh.uvActive = 0; } return own; }
  mesh.uvLayers ??= [{ name: DEFAULT, uvs: null }];
  mesh.uvLayers[activeAt(mesh)].uvs = structuredClone(mesh.uvs);
  mesh.uvLayers.push({ name: own, uvs: null });
  mesh.uvActive = mesh.uvLayers.length - 1;
  return own;
}
export function setActiveUVMap(mesh, name) {
  const at = mesh.uvLayers?.findIndex((l) => l.name === name) ?? -1;
  if (at < 0 || at === activeAt(mesh)) return at >= 0 || name === activeUVName(mesh);
  mesh.uvLayers[activeAt(mesh)].uvs = mesh.uvs;
  mesh.uvs = mesh.uvLayers[at].uvs ?? plainUVs(mesh.faces);
  mesh.uvLayers[at].uvs = null;
  mesh.uvActive = at;
  delete mesh.uvSel; delete mesh.uvSelE; delete mesh.uvPins;
  return true;
}
export function removeUVMap(mesh, name) {
  const names = uvMapsOf(mesh);
  const at = names.indexOf(name);
  if (at < 0) return false;
  if (!mesh.uvLayers) { mesh.uvs = null; tidy(mesh); return true; }
  const now = activeAt(mesh);
  if (at === now) {
    const other = at > 0 ? at - 1 : 1;
    if (names.length > 1) setActiveUVMap(mesh, names[other]); else mesh.uvs = null;
  }
  const active = activeUVName(mesh);
  mesh.uvLayers.splice(at, 1);
  mesh.uvActive = Math.max(0, mesh.uvLayers.findIndex((l) => l.name === active));
  tidy(mesh);
  return true;
}
export function renameUVMap(mesh, name, to) {
  const at = uvMapsOf(mesh).indexOf(name);
  if (at < 0 || !to.trim() || to === name) return false;
  const own = freeName(mesh, to);
  mesh.uvLayers ??= [{ name: DEFAULT, uvs: null }];
  mesh.uvLayers[at].name = own;
  if (mesh.uvRender === name) mesh.uvRender = own;
  mesh.uvActive ??= 0;
  tidy(mesh);
  return own;
}
export function setRenderedUVMap(mesh, name) { if (!uvMapsOf(mesh).includes(name)) return false; if (name === uvMapsOf(mesh)[0]) delete mesh.uvRender; else mesh.uvRender = name; return true; }
