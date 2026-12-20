// UsdPreviewSurface materials as node trees: every input, constant or wired, pictures with their wrapping and colour space, channels, scale and bias,
// 2D transforms, primvar readers, cut-outs by an opacity threshold and normal maps; put together as the reference's importer does.
const DEG2RAD = Math.PI / 180;
import { defaultMaterial } from './doc.js';
import { addLink, createNode, defaultShaderGraph } from './nodes.js';

const flat = (v) => (Array.isArray(v) ? v.flat(Infinity) : v);
const WRAP = { repeat: 'REPEAT', clamp: 'EXTEND', mirror: 'MIRROR', black: 'CLIP', useMetadata: 'REPEAT' };
// Inputs of the preview surface and where they go on the Principled BSDF; colours take their pictures as sRGB.
const INPUTS = [
  ['diffuseColor', 'Base Color', true], ['metallic', 'Metallic'], ['roughness', 'Roughness'], ['ior', 'IOR'], ['opacity', 'Alpha'],
  ['clearcoat', 'Coat Weight'], ['clearcoatRoughness', 'Coat Roughness'], ['emissiveColor', 'Emission', true], ['normal', 'Normal'],
];
const CHANNEL = { r: 'Red', g: 'Green', b: 'Blue' };

/**
 * Reads materials of a stage. `prims` the composed prims, `at(prim, name)` an attribute's value, `attr(prim, name)` the attribute, `picture(asset, space)` an
 * image's id (or null when the file is not there), `set` the importer's settings. Returns (path) → material id, made once.
 */
export function usdMaterialReader(doc, { prims, at, attr, picture, set }) {
  const made = new Map();
  const spaces = new Map(); // each picture keeps the colour space it was first read with, as one image of the reference does
  const read = (path) => {
    const prim = prims.get(path);
    if (!prim) return null;
    const name = prim.name;
    if (set.mtl_name_collision_mode === 'REFERENCE_EXISTING') { const old = doc.materials.find((m) => m.name === name); if (old) return old.id; }
    const mat = defaultMaterial(uniqueMaterialName(doc, name));
    doc.materials.push(mat);
    const surface = surfaceOf(prim);
    if (!surface) return mat.id;
    const value = (n) => at(surface, `inputs:${n}`);
    const color = value('diffuseColor');
    if (color != null) mat.baseColor = flat(color).slice(0, 3);
    for (const [ours, theirs] of [['metallic', 'metallic'], ['roughness', 'roughness']]) if (typeof value(theirs) === 'number') mat[ours] = value(theirs);
    mat.ior = typeof value('ior') === 'number' ? value('ior') : 1.5;
    if (!set.import_usd_preview) return mat.id;

    const graph = defaultShaderGraph(mat);
    const bsdf = graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    let row = 0;
    const put = (type, column, values = {}) => { const n = createNode(type, bsdf.x - 260 * column, bsdf.y + 220 - 170 * row, values); graph.nodes.push(n); return n; };
    const link = (from, to, input) => addLink(graph, from[0].id, from[1], to.id, input);
    bsdf.values.IOR = mat.ior;
    bsdf.values['Base Color'] = mat.baseColor;
    const textures = new Map();
    const split = new Map();

    /** The coordinates a texture reads: a primvar reader as a UV map node, a 2D transform as a mapping. */
    const coordinates = (shader) => {
      const wire = attr(shader, 'inputs:st')?.connect?.[0];
      const from = wire ? prims.get(wire.split('.')[0]) : null;
      if (!from) return null;
      const id = at(from, 'info:id');
      if (id === 'UsdTransform2d') {
        const inner = coordinates(Object.assign(Object.create(null), { attrs: new Map([['inputs:st', attr(from, 'inputs:in')]]) }));
        const t = flat(at(from, 'inputs:translation')) ?? [0, 0];
        const s = flat(at(from, 'inputs:scale')) ?? [1, 1];
        const map = put('MAPPING', 5, { Location: [t[0], t[1], 0], Rotation: [0, 0, (at(from, 'inputs:rotation') ?? 0) * DEG2RAD], Scale: [s[0], s[1], 1] });
        if (inner) link(inner, map, 'Vector');
        return [map, 'Vector'];
      }
      if (/^UsdPrimvarReader_float2/.test(id ?? '')) return [put('UV_MAP', 6, { uv_map: at(from, 'inputs:varname') ?? 'st' }), 'UV'];
      return null;
    };
    const texture = (shader, colour) => {
      if (textures.has(shader.path)) return textures.get(shader.path);
      row++;
      const file = at(shader, 'inputs:file');
      const asset = file?.asset ?? (typeof file === 'string' ? file : null);
      const told = at(shader, 'inputs:sourceColorSpace') ?? 'auto';
      const wanted = told === 'raw' ? 'Non-Color' : told === 'sRGB' ? 'sRGB' : colour ? 'sRGB' : 'Non-Color';
      const key = asset ?? '';
      if (!spaces.has(key)) spaces.set(key, wanted);
      const image = asset && set.import_textures_mode !== 'IMPORT_NONE' ? picture(asset, spaces.get(key)) : null;
      const node = put('TEX_IMAGE', 3, { image, colorspace: image ? spaces.get(key) : null, extension: WRAP[at(shader, 'inputs:wrapS')] ?? 'REPEAT', interpolation: 'Linear' });
      if (!image && asset) node.values.path = asset;
      const uv = coordinates(shader);
      if (uv) link(uv, node, 'Vector');
      // Scale and bias, but not for normals: the normal map node does that.
      const scale = flat(at(shader, 'inputs:scale'));
      const bias = flat(at(shader, 'inputs:bias'));
      const changed = (scale && scale.slice(0, 3).some((x) => x !== 1)) || (bias && bias.slice(0, 3).some((x) => x !== 0));
      const made2 = { node, scale, bias, changed };
      textures.set(shader.path, made2);
      return made2;
    };
    /** What feeds an input: a value, or [node, output]. */
    const source = (input, colour, normal = false) => {
      const wire = attr(surface, `inputs:${input}`)?.connect?.[0];
      if (!wire) return null;
      const [path, output = ''] = wire.split('.outputs:');
      const shader = prims.get(path);
      if (!shader) return null;
      const id = at(shader, 'info:id') ?? '';
      if (/^UsdPrimvarReader_/.test(id)) return [put('ATTRIBUTE', 2, { attribute_name: at(shader, 'inputs:varname') ?? '' }), /float$/.test(id) ? 'Fac' : /float2|float3|normal|point|vector/.test(id) && !colour ? 'Vector' : 'Color'];
      if (id !== 'UsdUVTexture') return null;
      const t = texture(shader, colour);
      if (output === 'a') return [t.node, 'Alpha'];
      let from = [t.node, 'Color'];
      const standard = normal && [0, 1, 2].every((i) => (t.scale?.[i] ?? 2) === 2 && (t.bias?.[i] ?? -1) === -1);
      if (normal && !standard) {
        // A normal map whose scale and bias are not the usual 2 and -1: undone first, then brought back to the 0..1 the node takes.
        if (!t.normalised) {
          const own = put('VECTOR_MATH', 2, { operation: 'MULTIPLY_ADD', B: (t.scale ?? [1, 1, 1]).slice(0, 3), C: (t.bias ?? [0, 0, 0]).slice(0, 3) });
          link(from, own, 'A');
          t.normalised = put('VECTOR_MATH', 2, { operation: 'MULTIPLY_ADD', B: [0.5, 0.5, 0.5], C: [0.5, 0.5, 0.5] });
          link([own, 'Vector'], t.normalised, 'A');
        }
        from = [t.normalised, 'Vector'];
      } else if (t.changed && !normal) {
        if (!t.scaled) {
          t.scaled = put('VECTOR_MATH', 2, { operation: 'MULTIPLY_ADD', B: (t.scale ?? [1, 1, 1]).slice(0, 3), C: (t.bias ?? [0, 0, 0]).slice(0, 3) });
          link(from, t.scaled, 'A');
        }
        from = [t.scaled, 'Vector'];
      }
      if (CHANNEL[output]) {
        const k = from[0].id;
        if (!split.has(k)) { const n = put('SEPARATE_COLOR', 1); link(from, n, 'Color'); split.set(k, n); }
        return [split.get(k), CHANNEL[output]];
      }
      return from;
    };

    const specular = Number(value('useSpecularWorkflow') ?? 0) === 1;
    const wiredAlpha = Boolean(attr(surface, 'inputs:opacity')?.connect);
    for (const [input, socket, colour] of [...INPUTS, ...(specular || attr(surface, 'inputs:specularColor') ? [['specularColor', 'Specular Tint', true]] : [])]) {
      const wire = source(input, colour, input === 'normal');
      if (input === 'normal') {
        if (!wire) continue;
        const n = put('NORMAL_MAP', 1, { Strength: 1 });
        link(wire, n, 'Color');
        link([n, 'Normal'], bsdf, 'Normal');
        continue;
      }
      if (input === 'opacity' && wire) {
        const threshold = value('opacityThreshold') ?? 0;
        if (threshold > 0) {
          const less = put('MATH', 1, { operation: 'LESS_THAN', B: threshold });
          link(wire, less, 'A');
          const cut = put('MATH', 1, { operation: 'SUBTRACT', A: 1 });
          link([less, 'Value'], cut, 'B');
          link([cut, 'Value'], bsdf, socket);
        } else link(wire, bsdf, socket);
        continue;
      }
      if (wire) link(wire, bsdf, socket);
      else {
        const v = value(input);
        if (v == null) continue;
        bsdf.values[socket] = Array.isArray(v) ? flat(v).slice(0, 3) : v;
      }
      if (input === 'emissiveColor') bsdf.values['Emission Strength'] = 1;
    }
    if (attr(surface, 'inputs:emissiveColor') == null) Object.assign(bsdf.values, { Emission: [1, 1, 1], 'Emission Strength': 0 });
    if (typeof value('opacity') === 'number') mat.alpha = value('opacity');
    if (set.set_material_blend && (wiredAlpha || (value('opacity') ?? 1) < 1) && !((value('opacityThreshold') ?? 0) > 0)) mat.renderMethod = 'BLENDED';
    mat.useNodes = true;
    mat.nodes = graph;
    return mat.id;
  };
  /** The UsdPreviewSurface a material's surface output leads to. */
  const surfaceOf = (prim) => {
    for (const key of ['outputs:surface', 'outputs:preview:surface', ...[...prim.attrs.keys()].filter((k) => k.endsWith(':surface'))]) {
      const wire = attr(prim, key)?.connect?.[0];
      const shader = wire ? prims.get(wire.split('.')[0]) : null;
      if (shader && at(shader, 'info:id') === 'UsdPreviewSurface') return shader;
    }
    return prim.children.find((c) => at(c, 'info:id') === 'UsdPreviewSurface') ?? null;
  };
  return (path) => {
    if (!path) return null;
    if (!made.has(path)) made.set(path, read(path));
    return made.get(path);
  };
}

function uniqueMaterialName(doc, name) {
  const taken = new Set(doc.materials.map((m) => m.name));
  if (!taken.has(name)) return name;
  for (let i = 1; ; i++) { const next = `${name}.${String(i).padStart(3, '0')}`; if (!taken.has(next)) return next; }
}
