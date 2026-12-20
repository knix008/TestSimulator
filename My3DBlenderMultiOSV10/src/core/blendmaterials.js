// Materials, pictures, the world, light trees and the compositor of a .blend file. A material that is one Principled surface with plain values stays a
// plain material here; anything more comes along as its node tree (blendnodes.js).
import { follow, listOf, record } from './blendfile.js';
import { drawnStyle, materialLineArt } from './blendlineart.js';
import { followed, readBlendTree, readProperties } from './blendnodes.js';
import { tidy } from './blendsettings.js';
import { createDocument, defaultMaterial, newId } from './doc.js';
import { EXTRA_SOCKETS } from './nodes.js';
import { freeName } from './opprops.js';
import { encodePNGDataUrl } from './paint.js';
import { keepLight, keepPicture } from './picturefile.js';
import { worldsOf } from './scenes.js';
import { generatedPicture } from './imageedit.js';

export const nameOf = (rec, fallback) => (rec?.sub('id')?.get('name') ?? `XX${fallback}`).slice(2);

/** The bytes of a packed file, or null. */
export function packedBytes(file, pointer) {
  const pf = followed(file, pointer);
  const bytes = pf && follow(file, pf.get('data'));
  return bytes ? file.bytes.subarray(bytes.data, bytes.data + (pf.get('size') ?? bytes.size)) : null;
}

/** Where a picture comes from, and the spaces whose numbers are used as they are. */
const GENERATED = 4; const TILED = 6; const GENERATED_TILE = 2;
const WITHOUT_LOOK = new Set(['Non-Color', 'Non-Colour Data', 'Raw', 'Linear', 'Linear Rec.709']);

/** Socket names older versions had for what EXTRA_SOCKETS and the plain fields hold. */
const FIELD_OF = {
  ...EXTRA_SOCKETS, 'Base Color': 'baseColor', Metallic: 'metallic', Roughness: 'roughness', IOR: 'ior', Alpha: 'alpha', 'Specular IOR Level': 'specular', Specular: 'specular', 'Transmission Weight': 'transmission', Transmission: 'transmission',
  'Emission Color': 'emission', Emission: 'emission', 'Emission Strength': 'emissionStrength', Subsurface: 'subsurface', Clearcoat: 'coat', 'Clearcoat Roughness': 'coatRoughness', Sheen: 'sheen',
};

/** Reads everything that has a look: one for a file, keeping what it has read. `ctx` is what a node tree needs besides (object, collection). */
export function lookReader(file, doc, left, ctx) {
  const pictures = new Map();
  const reasons = new Map();
  const plain = new Set();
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
    const packed = listOf(file, ima.sub('packedfiles'));
    const space = ima.sub('colorspace_settings')?.get('name') || null;
    const tiled = ima.get('source') === TILED;
    const generated = (of) => {
      const size = (k, def) => of.get(k) ?? ima.get(k) ?? def;
      const light = Boolean((of.get('gen_flag') ?? ima.get('gen_flag') ?? 0) & 1);
      const made = generatedPicture(['BLANK', 'UV_GRID', 'COLOR_GRID'][size('gen_type', 0)] ?? 'BLANK', size('gen_x') || 1024, size('gen_y') || 1024, size('gen_color', [0, 0, 0, 1]), light);
      return light ? keepLight(made) : { dataUrl: encodePNGDataUrl(made) };
    };
    const kept = (bytes) => keepPicture(bytes, space && WITHOUT_LOOK.has(space) ? 'Linear Rec.709' : space === 'sRGB' ? 'sRGB' : null);
    let entry;
    try {
      if (tiled) {
        const list = listOf(file, ima.sub('tiles')).map((tile) => {
          const number = tile.get('tile_number'); const own = packed.find((x) => x.get('tile_number') === number); const bytes = own && packedBytes(file, own.get('packedfile'));
          if (!bytes && !((tile.get('gen_flag') ?? 0) & GENERATED_TILE)) { left.add(`Image ${name}: tile ${number} is an outside file`); return null; }
          return { number, label: tile.get('label') ?? '', ...(bytes ? kept(bytes) : generated(tile)) };
        }).filter(Boolean).sort((x, y) => x.number - y.number);
        if (!list.length) return no('its tiles are outside files');
        entry = { dataUrl: list[0].dataUrl, ...(list[0].file ? { file: list[0].file } : {}), tiles: list, activeTile: list[0].number };
      } else {
        const raw = packed.length ? packedBytes(file, packed[0].get('packedfile')) : packedBytes(file, ima.get('packedfile'));
        if (raw) entry = kept(raw); else if (ima.get('source') === GENERATED) entry = generated(followed(file, ima.sub('tiles')?.get('first')) ?? ima); else return no('its picture is an outside file');
      }
    } catch (error) { return no(`its picture cannot be read (${error.message})`); }
    if (space && space !== 'sRGB') { if (!WITHOUT_LOOK.has(space)) left.add(`Image ${name}: its numbers are in the space "${space}", they are taken as sRGB`); else plain.add(pointer); }
    entry = { id: `img_blend_${follow(file, pointer).old}`, name, ...entry };
    if (!(doc.images ??= []).some((x) => x.id === entry.id)) doc.images.push(entry);
    pictures.set(pointer, entry.id);
    return entry.id;
  };

  const trees = {
    ...ctx, left, groups, image, imageEntry: (pointer) => doc.images?.find((x) => x.id === pictures.get(pointer)) ?? null, whyNoImage: (pointer) => reasons.get(pointer) ?? null, imageIsPlain: (pointer) => plain.has(pointer),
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
    const lines = materialLineArt(ma);
    if (lines) mat.lineArt = lines;
    // Whether the path tracer looks for its glow, and on which sides; the file holds it only when it is not Auto.
    const sampling = ['NONE', 'AUTO', 'FRONT', 'BACK', 'FRONT_BACK'][readProperties(file, ma.sub('id')?.get('properties')).get('cycles')?.get?.('emission_sampling')];
    if (sampling && sampling !== 'AUTO') mat.emissionSampling = sampling;
    const drawn = drawnStyle(followed(file, ma.get('gp_style')), image);
    if (drawn) mat.gp = drawn;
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
    fillWorld(wo, name, doc.world);
  };
  const worlds = new Map();
  /** Another world of the file, which a view layer puts behind what it shows. */
  const worldId = (pointer) => {
    const wo = followed(file, pointer);
    if (!wo) return null;
    if (!worlds.has(pointer)) {
      const made = { ...structuredClone(createDocument().world), id: newId('world'), name: freeName(worldsOf(doc).map((w) => w.name), nameOf(wo, 'World')) };
      fillWorld(wo, made.name, made);
      doc.worlds.push(made);
      worlds.set(pointer, made.id);
    }
    return worlds.get(pointer);
  };
  const fillWorld = (wo, name, into) => {
    const plain = [wo.get('horr') ?? 0.05, wo.get('horg') ?? 0.05, wo.get('horb') ?? 0.05];
    const graph = wo.get('use_nodes') === 0 ? null : tree(wo.get('nodetree'), 'WORLD', `World ${name}`);
    const background = graph && wiredInto(graph, graph.nodes.find((n) => n.type === 'OUTPUT_WORLD'), 'Surface')?.node;
    if (!graph) { into.color = plain; return; }
    if (background?.type === 'BACKGROUND') { into.color = background.values.Color ?? [0.8, 0.8, 0.8]; into.strength = background.values.Strength ?? 1; if (!wired(graph, background)) return; }
    into.nodes = graph;
    into.useNodes = true;
    for (const [to, from] of [['start', 'miststa'], ['depth', 'mistdist']]) if (wo.get(from) != null) (into.mist ??= {})[to] = wo.get(from);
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

  return { image, material, materialId: trees.material, world, worldId, lightTree, compositor, tree };
}
