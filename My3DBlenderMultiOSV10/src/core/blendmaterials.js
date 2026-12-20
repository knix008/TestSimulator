// Materials, pictures, the world, light trees and the compositor of a .blend file. A material that is one Principled surface with plain values stays a
// plain material here; anything more comes along as its node tree (blendnodes.js).
import { follow, listOf, record } from './blendfile.js';
import { followed, readBlendTree } from './blendnodes.js';
import { tidy } from './blendsettings.js';
import { defaultMaterial } from './doc.js';
import { EXTRA_SOCKETS } from './nodes.js';
import { createImageBuffer, encodePNGDataUrl } from './paint.js';

export const nameOf = (rec, fallback) => (rec?.sub('id')?.get('name') ?? `XX${fallback}`).slice(2);

const base64 = (bytes) => {
  if (typeof btoa === 'function') { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); }
  return Buffer.from(bytes).toString('base64');
};

/** What kind of picture file the bytes are, as the browser names it, or the name of a kind it cannot show. */
function pictureKind(b) {
  const starts = (...x) => x.every((v, i) => b[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png' };
  if (starts(0xff, 0xd8)) return { mime: 'image/jpeg' };
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57) return { mime: 'image/webp' };
  if (starts(0x42, 0x4d)) return { mime: 'image/bmp' };
  if (starts(0x76, 0x2f, 0x31, 0x01)) return { other: 'OpenEXR' };
  if (starts(0x23, 0x3f)) return { other: 'Radiance HDR' };
  if (starts(0x49, 0x49) || starts(0x4d, 0x4d)) return { other: 'TIFF' };
  return { other: 'TGA or another kind' };
}

/** The bytes of a packed file, or null. */
export function packedBytes(file, pointer) {
  const pf = followed(file, pointer);
  const bytes = pf && follow(file, pf.get('data'));
  return bytes ? file.bytes.subarray(bytes.data, bytes.data + (pf.get('size') ?? bytes.size)) : null;
}

/** Socket names older versions had for what EXTRA_SOCKETS and the plain fields hold. */
const FIELD_OF = {
  ...EXTRA_SOCKETS, 'Base Color': 'baseColor', Metallic: 'metallic', Roughness: 'roughness', IOR: 'ior', Alpha: 'alpha', 'Specular IOR Level': 'specular', Specular: 'specular', 'Transmission Weight': 'transmission', Transmission: 'transmission',
  'Emission Color': 'emission', Emission: 'emission', 'Emission Strength': 'emissionStrength', Subsurface: 'subsurface', Clearcoat: 'coat', 'Clearcoat Roughness': 'coatRoughness', Sheen: 'sheen',
};

/** Reads everything that has a look: one for a file, keeping what it has read. `ctx` is what a node tree needs besides (object, collection). */
export function lookReader(file, doc, left, ctx) {
  const pictures = new Map();
  const reasons = new Map();
  const materials = new Map();
  const groups = new Map();

  /** The id of a picture in the document, or null with the reason kept. */
  const image = (pointer) => {
    if (!pointer) return null;
    if (pictures.has(pointer)) return pictures.get(pointer);
    const no = (why) => { reasons.set(pointer, why); pictures.set(pointer, null); return null; };
    const ima = followed(file, pointer);
    if (!ima) return no('its picture is not in the file');
    const name = nameOf(ima, 'Image');
    const tiles = listOf(file, ima.sub('packedfiles'));
    const raw = tiles.length ? packedBytes(file, tiles[0].get('packedfile')) : packedBytes(file, ima.get('packedfile'));
    let dataUrl = null;
    if (raw) {
      const kind = pictureKind(raw);
      if (!kind.mime) return no(`its picture is in a format that is not read here (${kind.other})`);
      dataUrl = `data:${kind.mime};base64,${base64(raw)}`;
      if (tiles.length > 1) left.add(`Image ${name}: ${tiles.length} pictures side by side, the first is used`);
    } else if (ima.get('source') === 4) {
      const size = followed(file, ima.sub('tiles')?.get('first')) ?? ima;
      if ((size.get('gen_type') ?? ima.get('gen_type') ?? 0) !== 0) return no('a generated test grid');
      dataUrl = encodePNGDataUrl(createImageBuffer(size.get('gen_x') || 1024, size.get('gen_y') || 1024, size.get('gen_color') ?? ima.get('gen_color') ?? [0, 0, 0, 1]));
    } else return no('its picture is an outside file');
    const entry = { id: `img_blend_${follow(file, pointer).old}`, name, dataUrl };
    if (!(doc.images ??= []).some((x) => x.id === entry.id)) doc.images.push(entry);
    pictures.set(pointer, entry.id);
    return entry.id;
  };

  const trees = {
    ...ctx, left, groups, image, whyNoImage: (pointer) => reasons.get(pointer) ?? null,
    material: (pointer) => material(follow(file, pointer))?.id ?? null,
    remember: (group) => { if (!(doc.nodeGroups ??= []).some((g) => g.id === group.id)) doc.nodeGroups.push(structuredClone(group)); },
  };
  /** A tree pointed at, as a graph, or null. */
  const tree = (pointer, kind, label, more = {}) => { const nt = followed(file, pointer); return nt ? readBlendTree(file, nt, kind, { ...trees, label, ...more }) : null; };

  /** What the one output node takes into a socket. */
  const wiredInto = (graph, node, name) => { const l = graph.links.find((x) => x.to === node?.id && x.in === name); return l ? { node: graph.nodes.find((n) => n.id === l.from), out: l.out } : null; };
  const wired = (graph, node) => graph.links.some((l) => l.to === node.id);

  function material(block) {
    if (!block) return null;
    if (materials.has(block.old)) return materials.get(block.old);
    const ma = record(file, file.structs[block.index], block.data);
    const mat = { ...defaultMaterial(nameOf(ma, 'Material')), baseColor: [ma.get('r') ?? 0.8, ma.get('g') ?? 0.8, ma.get('b') ?? 0.8], metallic: ma.get('metallic') ?? 0, roughness: ma.get('roughness') ?? 0.5, alpha: ma.get('alpha') ?? 1 };
    doc.materials.push(mat);
    materials.set(block.old, mat);
    if (ma.get('use_nodes') === 0) return mat;
    const before = new Set(left);
    const graph = tree(ma.get('nodetree'), 'SHADER', `Material ${mat.name}`);
    if (!graph) return mat;
    const output = graph.nodes.find((n) => n.type === 'OUTPUT_MATERIAL');
    const surface = wiredInto(graph, output, 'Surface')?.node;
    const main = surface?.type === 'BSDF_PRINCIPLED' ? surface : graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    // The plain fields follow the Principled surface either way: the solid view and the exporters use them.
    for (const [name, key] of Object.entries(FIELD_OF)) { const v = main?.values[name]; if (v != null && key in mat) mat[key] = Array.isArray(v) ? v.slice(0, 3) : v; }
    const simple = surface?.type === 'BSDF_PRINCIPLED' && !wired(graph, surface) && graph.links.filter((l) => l.to === output.id).length === 1 && Object.keys(surface.values).every((k) => FIELD_OF[k]);
    if (simple) return mat;
    mat.nodes = graph;
    mat.useNodes = Boolean(surface || wiredInto(graph, output, 'Volume'));
    if (!mat.useNodes && [...left].some((x) => !before.has(x))) left.add(`Material ${mat.name}: what its output shows is not here, so it keeps its plain colours`);
    return mat;
  }

  /** The world, when the document's own is still as it came. */
  const world = (pointer) => {
    const wo = followed(file, pointer);
    if (!wo) return;
    const name = nameOf(wo, 'World');
    const fresh = !doc.world.useNodes && !doc.world.nodes && doc.world.strength === 1 && doc.world.color.every((x) => Math.abs(x - 0.05) < 1e-6);
    if (!fresh) { left.add(`World ${name}: this document has its own`); return; }
    const plain = [wo.get('horr') ?? 0.05, wo.get('horg') ?? 0.05, wo.get('horb') ?? 0.05];
    const graph = wo.get('use_nodes') === 0 ? null : tree(wo.get('nodetree'), 'WORLD', `World ${name}`);
    const background = graph && wiredInto(graph, graph.nodes.find((n) => n.type === 'OUTPUT_WORLD'), 'Surface')?.node;
    if (!graph) { doc.world.color = plain; return; }
    if (background?.type === 'BACKGROUND') { doc.world.color = background.values.Color ?? [0.8, 0.8, 0.8]; doc.world.strength = background.values.Strength ?? 1; if (!wired(graph, background)) return; }
    doc.world.nodes = graph;
    doc.world.useNodes = true;
    for (const [to, from] of [['start', 'miststa'], ['depth', 'mistdist']]) if (wo.get(from) != null) (doc.world.mist ??= {})[to] = wo.get(from);
  };

  /** A light's tree: one plain emission is folded into the light, anything more stays a tree of its own. */
  const lightTree = (lamp, light, name) => {
    if (!lamp.get('use_nodes') || !lamp.get('nodetree')) return;
    const graph = tree(lamp.get('nodetree'), 'LIGHT', `Light ${name}`);
    const glow = graph && wiredInto(graph, graph.nodes.find((n) => n.type === 'OUTPUT_LIGHT'), 'Surface')?.node;
    if (!graph) return;
    if (glow?.type === 'EMISSION' && !wired(graph, glow)) {
      const shine = (glow.values.Color ?? [1, 1, 1]).slice(0, 3).map((x) => x * (glow.values.Strength ?? 1));
      // The light keeps a colour no brighter than 1; the rest is its power.
      const top = Math.max(1, ...shine);
      light.color = light.color.map((x, k) => tidy((x * shine[k]) / top));
      light.energy = tidy(light.energy * top);
      return;
    }
    light.nodes = graph;
    light.useNodes = true;
  };

  const compositor = (pointer, enabled, frameSize) => {
    if (!pointer) return;
    if (doc.compositor) { left.add('Compositor: this document has its own'); return; }
    const graph = tree(pointer, 'COMPOSITOR', 'Compositor', { frameSize });
    if (!graph?.nodes.length) return;
    doc.compositor = graph;
    doc.compositorEnabled = Boolean(enabled);
  };

  return { image, material, materialId: trees.material, world, lightTree, compositor, tree };
}
