// Materials of a glTF file as node trees: every texture slot, texture transforms and the material extensions. The trees are put together as the reference's
// importer does, so that they go back out the same. What a render here has no place for stays with the material (`gltf`), and the exporter writes it again.
import { defaultMaterial, newId } from './doc.js';
import { addLink, createGroupNode, createNode, defaultShaderGraph } from './nodes.js';

export const OUTPUT_GROUP = 'glTF Material Output';
const INPUTS = [['Occlusion', 'VALUE', 1], ['Thickness', 'VALUE', 0], ['Specular', 'VALUE', 1], ['Specular Color', 'RGBA', [1, 1, 1]]];
/** The group whose inputs say what only a file knows: gltfextras.js reads them. */
export const outputGroup = () => ({
  id: 'grp_gltf_output', name: OUTPUT_GROUP, inputs: INPUTS.map(([name, type, def]) => ({ name, type, def })), outputs: [],
  graph: { kind: 'SHADER', nodes: [{ ...createNode('NG_INPUT', 0, 0), sockets: INPUTS.map(([name, type, def]) => ({ name, type, def })) }], links: [] },
});

const near = (a, b) => Math.abs(a - b) < 1e-9;
const white = (c) => c.slice(0, 3).every((x) => near(x, 1));

/** `pictures(textureIndex)`: { id, sampler } of a texture, or null. Returns (index, coloured) → material; `coloured`: the mesh brings its own colours. */
export function materialReader(doc, json, pictures, uvName = (n) => (n ? `UVMap.${String(n).padStart(3, '0')}` : 'UVMap')) {
  const made = new Map();
  const read = (index, coloured) => {
    // What a mesh without a material but with colours gets.
    const source = index == null ? { name: 'DefaultMaterial', doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.5 } } : json.materials[index];
    const ext = source.extensions ?? {};
    const pbr = source.pbrMetallicRoughness ?? {};
    const gloss = ext.KHR_materials_pbrSpecularGlossiness;
    const factor = (gloss ? gloss.diffuseFactor : pbr.baseColorFactor) ?? [1, 1, 1, 1];
    const mat = { ...defaultMaterial(source.name ?? `Material_${index}`), ior: ext.KHR_materials_ior?.ior ?? (gloss ? 1000 : 1.5) };
    const graph = defaultShaderGraph(mat);
    const bsdf = graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    const output = graph.nodes.find((n) => n.type === 'OUTPUT_MATERIAL');
    let wired = false;
    let row = 0;
    const put = (type, column, values = {}) => { const n = createNode(type, bsdf.x - 260 * column, bsdf.y + 220 - 170 * row, values); graph.nodes.push(n); wired = true; return n; };
    const link = (from, to, input) => addLink(graph, from[0].id, from[1], to.id, input);
    const set = (name, value) => { if (Array.isArray(value) && typeof value[0]?.type === 'string') link(value, bsdf, name); else bsdf.values[name] = value; };

    /** A texture's node, with its coordinates where they are not the plain ones: [node, 'Color']. */
    const texture = (info, space = 'Non-Color') => {
      const picture = info && pictures(info.index);
      if (!picture) return null;
      row++;
      const { wrapS = 10497, wrapT = 10497, magFilter } = picture.sampler ?? {};
      const same = wrapS === wrapT;
      const WRAP = { 33071: 'EXTEND', 33648: 'MIRROR', 10497: 'REPEAT' };
      const node = put('TEX_IMAGE', 3, { image: picture.id, colorspace: space, interpolation: magFilter === 9728 ? 'Closest' : 'Linear', extension: same ? WRAP[wrapS] ?? 'REPEAT' : 'EXTEND' });
      const turn = info.extensions?.KHR_texture_transform;
      const set_ = turn?.texCoord ?? info.texCoord ?? 0;
      let from = null;
      if (turn || set_ || !same) from = [put('UV_MAP', same ? 5 : 8, { uv_map: uvName(set_) }), 'UV'];
      if (turn) {
        const [[ox, oy], r, [sx, sy]] = [turn.offset ?? [0, 0], turn.rotation ?? 0, turn.scale ?? [1, 1]];
        const map = put('MAPPING', same ? 4 : 7, { Location: [ox + Math.sin(r) * sy, 1 - oy - Math.cos(r) * sy, 0], Rotation: [0, 0, r], Scale: [sx, sy, 1] });
        link(from, map, 'Vector');
        from = [map, 'Vector'];
      }
      if (!same) {
        // Each way round by itself: pictures here repeat alike in both.
        const [apart, whole] = [put('SEPARATE_XYZ', 6), put('COMBINE_XYZ', 4)];
        link(from, apart, 'Vector');
        for (const [axis, wrap] of [['X', wrapS], ['Y', wrapT]]) {
          if (wrap === 33071) { link([apart, axis], whole, axis); continue; }
          const m = put('MATH', 5, { operation: wrap === 33648 ? 'PINGPONG' : 'WRAP', B: wrap === 33648 ? 1 : 0, C: 1 });
          if (wrap !== 33648) m.values.B = 1, m.values.C = 0;
          link([apart, axis], m, 'A');
          link([m, 'Value'], whole, axis);
        }
        from = [whole, 'Vector'];
      }
      if (from) link(from, node, 'Vector');
      return [node, 'Color'];
    };
    const math = (operation, a, b, column = 1) => {
      const n = put('MATH', column, { operation });
      for (const [name, x] of [['A', a], ['B', b]]) if (Array.isArray(x)) link(x, n, name); else if (x != null) n.values[name] = x;
      return [n, 'Value'];
    };
    const times = (from, k) => (near(k, 1) ? from : math('MULTIPLY', from, k));
    const split = new Map();
    const channel = (from, name) => {
      if (!from) return null;
      if (!split.has(from[0])) { const n = put('SEPARATE_COLOR', 2); link(from, n, 'Color'); split.set(from[0], n); }
      return [split.get(from[0]), name];
    };
    const tinted = (a, b) => {
      const n = put('MIX', 1, { data_type: 'RGBA', blend_type: 'MULTIPLY', Factor: 1 });
      for (const [name, x] of [['A', a], ['B', b]]) if (typeof x[0] === 'object') link(x, n, name); else n.values[name] = x.slice(0, 3);
      return [n, 'Result'];
    };
    const seen = new Map();
    const shared = (info) => { const key = JSON.stringify(info ?? null); if (!seen.has(key)) seen.set(key, texture(info)); return seen.get(key); };
    /** A value that a picture's channel scales. */
    const scaled = (value, info, name) => { const from = channel(shared(info), name); return from ? times(from, value) : value; };
    const bent = (info) => {
      const from = shared(info);
      if (!from) return null;
      const n = put('NORMAL_MAP', 1, { Strength: info.scale ?? 1 });
      const uv = info.extensions?.KHR_texture_transform?.texCoord ?? info.texCoord ?? 0;
      if (uv) n.values.uv_map = uvName(uv);
      link(from, n, 'Color');
      return [n, 'Normal'];
    };

    // Colour and what shows through
    const paint = texture(gloss ? gloss.diffuseTexture : pbr.baseColorTexture, 'sRGB');
    const own = coloured ? [put('VERTEX_COLOR', 2, { layer_name: '' }), 'Color'] : null;
    let color = paint;
    if (own) color = color ? tinted(color, own) : own;
    if (color && !white(factor)) color = tinted(color, factor);
    const mode = source.alphaMode ?? 'OPAQUE';
    let alpha = factor[3] ?? 1;
    if (mode !== 'OPAQUE') {
      let through = paint ? [paint[0], 'Alpha'] : null;
      if (own) through = through ? math('MULTIPLY', through, [own[0], 'Alpha']) : [own[0], 'Alpha'];
      if (through) alpha = times(through, alpha);
      if (mode === 'MASK') {
        const cutoff = source.alphaCutoff ?? 0.5;
        alpha = Array.isArray(alpha) ? math('SUBTRACT', 1, math('LESS_THAN', alpha, cutoff, 2)) : alpha < cutoff ? 0 : 1;
      }
    } else alpha = 1;
    mat.backfaceCulling = !source.doubleSided;
    mat.renderMethod = mode === 'BLEND' ? 'BLENDED' : 'DITHERED';

    if (ext.KHR_materials_unlit) {
      // Only its colour, as bright as it is: light of its own to the camera, nothing to any other ray.
      const [glow, clear, path, mix] = [put('EMISSION', 1, { Strength: 1 }), put('TRANSPARENT', 1), put('LIGHT_PATH', 2), put('MIX_SHADER', 0)];
      if (color) link(color, glow, 'Color'); else glow.values.Color = factor.slice(0, 3);
      let last = [glow, 'Emission'];
      if (Array.isArray(alpha) || alpha < 1) {
        const veil = put('MIX_SHADER', 0);
        if (Array.isArray(alpha)) link(alpha, veil, 'Fac'); else veil.values.Fac = alpha;
        link([put('TRANSPARENT', 1), 'BSDF'], veil, 'Shader 1');
        link(last, veil, 'Shader 2');
        last = [veil, 'Shader'];
      }
      link([path, 'Is Camera Ray'], mix, 'Fac');
      link([clear, 'BSDF'], mix, 'Shader 1');
      link(last, mix, 'Shader 2');
      graph.nodes = graph.nodes.filter((n) => n !== bsdf);
      graph.links = graph.links.filter((l) => l.from !== bsdf.id && l.to !== bsdf.id);
      link([mix, 'Shader'], output, 'Surface');
      Object.assign(mat, { baseColor: factor.slice(0, 3), roughness: 1, specular: 0, useNodes: true, nodes: graph });
      if (!Array.isArray(alpha)) mat.alpha = alpha;
      return mat;
    }
    set('Base Color', color ?? factor.slice(0, 3));
    set('Alpha', alpha);
    if (gloss) {
      // The older way to say it: a mirror colour and how smooth, instead of metal and rough.
      set('Metallic', 0);
      set('IOR', 1000);
      const tint = gloss.specularFactor ?? [1, 1, 1];
      const smooth = gloss.glossinessFactor ?? 1;
      const both = texture(gloss.specularGlossinessTexture, 'sRGB');
      set('Specular Tint', both ? (white(tint) ? both : tinted(both, tint)) : tint.slice(0, 3));
      set('Roughness', both ? math('SUBTRACT', 1, times([both[0], 'Alpha'], smooth)) : 1 - smooth);
    } else {
      set('IOR', mat.ior);
      set('Metallic', scaled(pbr.metallicFactor ?? 1, pbr.metallicRoughnessTexture, 'Blue'));
      set('Roughness', scaled(pbr.roughnessFactor ?? 1, pbr.metallicRoughnessTexture, 'Green'));
    }
    const normal = bent(source.normalTexture);
    if (normal) set('Normal', normal);

    const strength = ext.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const shine = source.emissiveFactor ?? [0, 0, 0];
    const lit = texture(source.emissiveTexture, 'sRGB');
    if (shine.some((x) => x > 0)) {
      const even = shine.every((x) => near(x, shine[0]));
      if (lit) { set('Emission', even ? lit : tinted(lit, shine)); set('Emission Strength', even ? shine[0] * strength : strength); }
      else { set('Emission', shine.slice(0, 3)); set('Emission Strength', strength); }
    } else { set('Emission', [1, 1, 1]); set('Emission Strength', 0); }

    const extras = {};
    const coat = ext.KHR_materials_clearcoat;
    if (coat) {
      set('Coat Weight', scaled(coat.clearcoatFactor ?? 0, coat.clearcoatTexture, 'Red'));
      set('Coat Roughness', scaled(coat.clearcoatRoughnessFactor ?? 0, coat.clearcoatRoughnessTexture, 'Green'));
      const n = bent(coat.clearcoatNormalTexture);
      if (n) set('Coat Normal', n);
    }
    const sheen = ext.KHR_materials_sheen;
    if (sheen) {
      const tint = sheen.sheenColorFactor ?? [0, 0, 0];
      const map = texture(sheen.sheenColorTexture, 'sRGB');
      set('Sheen Weight', 1);
      set('Sheen Tint', map ? (white(tint) ? map : tinted(map, tint)) : tint.slice(0, 3));
      const rough = shared(sheen.sheenRoughnessTexture);
      set('Sheen Roughness', rough ? times([rough[0], 'Alpha'], sheen.sheenRoughnessFactor ?? 0) : sheen.sheenRoughnessFactor ?? 0);
    }
    const through = ext.KHR_materials_transmission;
    if (through) set('Transmission', scaled(through.transmissionFactor ?? 0, through.transmissionTexture, 'Red'));
    const shiny = ext.KHR_materials_specular;
    if (shiny) {
      const tint = shiny.specularColorFactor ?? [1, 1, 1];
      const level = shared(shiny.specularTexture);
      set('Specular', level ? times([level[0], 'Alpha'], (shiny.specularFactor ?? 1) / 2) : (shiny.specularFactor ?? 1) / 2);
      const map = texture(shiny.specularColorTexture, 'sRGB');
      set('Specular Tint', map ? (white(tint) ? map : tinted(map, tint)) : tint.slice(0, 3));
    }
    const brushed = ext.KHR_materials_anisotropy;
    if (brushed) {
      const [amount, turn] = [brushed.anisotropyStrength ?? 0, brushed.anisotropyRotation ?? 0];
      const map = shared(brushed.anisotropyTexture);
      if (map) {
        const way = put('VECTOR_MATH', 2, { operation: 'MULTIPLY_ADD', B: [2, 2, 1], C: [-1, -1, 0] });
        link(map, way, 'A');
        const apart = put('SEPARATE_XYZ', 2);
        link([way, 'Vector'], apart, 'Vector');
        set('Anisotropic', math('MULTIPLY', [apart, 'Z'], amount));
        set('Anisotropic Rotation', math('DIVIDE', math('ADD', math('ARCTAN2', [apart, 'Y'], [apart, 'X'], 2), turn), 2 * Math.PI));
        set('Tangent', [put('TANGENT', 1, { direction_type: 'UV_MAP' }), 'Tangent']);
      } else { set('Anisotropic', amount); set('Anisotropic Rotation', turn / (2 * Math.PI)); }
    }
    const film = ext.KHR_materials_iridescence;
    if (film) {
      extras.iridescence = { factor: film.iridescenceFactor ?? 0, minimum: film.iridescenceThicknessMinimum ?? 100 };
      if (film.iridescenceFactor > 0) {
        set('Thin Film IOR', film.iridescenceIor ?? 1.3);
        const [low, high] = [film.iridescenceThicknessMinimum ?? 100, film.iridescenceThicknessMaximum ?? 400];
        const map = channel(shared(film.iridescenceThicknessTexture), 'Green');
        set('Thin Film Thickness', map ? math('ADD', math('MULTIPLY', map, high - low, 2), low) : high);
      }
    }
    if (ext.KHR_materials_dispersion) extras.dispersion = ext.KHR_materials_dispersion.dispersion ?? 0;
    const volume = ext.KHR_materials_volume;
    const deep = volume && (volume.thicknessFactor || volume.thicknessTexture);
    if (volume && (volume.attenuationDistance != null || volume.attenuationColor)) {
      const fog = put('VOLUME_ABSORPTION', 0, { Color: (volume.attenuationColor ?? [1, 1, 1]).slice(0, 3), Density: volume.attenuationDistance ? 1 / volume.attenuationDistance : 0 });
      link([fog, 'Volume'], output, 'Volume');
    }
    if (source.occlusionTexture || deep) {
      const note = createGroupNode(outputGroup(), bsdf.x + 320, bsdf.y - 240);
      graph.nodes.push(note);
      wired = true;
      const dark = channel(shared(source.occlusionTexture && { ...source.occlusionTexture, strength: undefined }), 'Red');
      if (dark) {
        const k = source.occlusionTexture.strength ?? 1;
        // Less than the whole of it: what is left is mixed back to white.
        if (near(k, 1)) link(dark, note, 'Occlusion'); else link(math('ADD', math('MULTIPLY', dark, k, 2), 1 - k), note, 'Occlusion');
      }
      if (deep) { const t = scaled(volume.thicknessFactor ?? 0, volume.thicknessTexture, 'Green'); if (Array.isArray(t)) link(t, note, 'Thickness'); else note.values.Thickness = t; }
      if (!(doc.nodeGroups ??= []).some((g) => g.name === OUTPUT_GROUP)) doc.nodeGroups.push(outputGroup());
    }
    if (source.extras && typeof source.extras === 'object') mat.customProps = { ...source.extras };
    if (Object.keys(extras).length) mat.gltf = extras;

    const FIELDS = { 'Base Color': 'baseColor', Metallic: 'metallic', Roughness: 'roughness', IOR: 'ior', Specular: 'specular', Transmission: 'transmission', Alpha: 'alpha', Emission: 'emission', 'Emission Strength': 'emissionStrength', 'Coat Weight': 'coat', 'Coat Roughness': 'coatRoughness', 'Sheen Weight': 'sheen', 'Sheen Roughness': 'sheenRoughness', 'Sheen Tint': 'sheenTint', Anisotropic: 'anisotropic', 'Anisotropic Rotation': 'anisotropicRotation' };
    for (const [name, key] of Object.entries(FIELDS)) if (bsdf.values[name] != null && !graph.links.some((l) => l.to === bsdf.id && l.in === name)) mat[key] = structuredClone(bsdf.values[name]);
    if (color) mat.baseColor = factor.slice(0, 3);
    // One surface with plain values needs no tree.
    if (wired || Object.keys(bsdf.values).some((k) => !FIELDS[k] && JSON.stringify(bsdf.values[k]) !== JSON.stringify(createNode('BSDF_PRINCIPLED').values[k]) && !/^(Coat|Subsurface)/.test(k))) { mat.useNodes = true; mat.nodes = graph; }
    return mat;
  };
  return (index, coloured = false) => {
    const key = `${index ?? 'none'}${coloured ? '+' : ''}`;
    if (!made.has(key)) { const mat = read(index, coloured); mat.id = newId('mat'); doc.materials.push(mat); made.set(key, mat); }
    return made.get(key);
  };
}
