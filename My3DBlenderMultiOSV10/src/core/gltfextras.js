// What a `glTF Material Output` group in a material's tree says about it: occlusion, and how thick and how shiny it is. Such a group changes nothing
// in a render; a value or a picture given to one of its inputs goes into the file.
import { liveGraph } from './nodes.js';

const NAME = /^glTF (Material Output|Settings)/;
/** { occlusionTexture, extensions }, whichever there are. `textureFor(id)`: the number of an image's texture in the file, or null. */
export function materialExtras(material, textureFor) {
  const graph = material?.useNodes ? liveGraph(material.nodes) : null;
  const node = graph?.nodes.find((n) => n.type === 'GROUP' && NAME.test(n.group?.name ?? ''));
  if (!node) return {};
  const value = (name, plain) => node.values?.[name] ?? plain;
  /** The picture an input takes, through a node that separates its channels too. */
  const picture = (name) => {
    let link = graph.links.find((l) => l.to === node.id && l.in === name);
    let from = link && graph.nodes.find((n) => n.id === link.from);
    if (from && /^SEPARATE_(COLOR|RGB)$/.test(from.type)) { link = graph.links.find((l) => l.to === from.id); from = link && graph.nodes.find((n) => n.id === link.from); }
    const index = from?.type === 'TEX_IMAGE' && from.values?.image ? textureFor(from.values.image) : null;
    return index == null ? null : { index };
  };
  const out = {};
  const occlusion = picture('Occlusion');
  if (occlusion) out.occlusionTexture = occlusion;
  const extensions = {};
  const [shine, tint, shineMap, tintMap] = [value('Specular', 1), value('Specular Color', [1, 1, 1]).slice(0, 3), picture('Specular'), picture('Specular Color')];
  if (shine !== 1 || tint.some((c) => c !== 1) || shineMap || tintMap) extensions.KHR_materials_specular = { specularFactor: shineMap ? 1 : shine, specularColorFactor: tintMap ? [1, 1, 1] : tint, ...(shineMap ? { specularTexture: shineMap } : {}), ...(tintMap ? { specularColorTexture: tintMap } : {}) };
  const [thick, thickMap] = [value('Thickness', 0), picture('Thickness')];
  if (thick > 0 || thickMap) extensions.KHR_materials_volume = { thicknessFactor: thickMap ? 1 : thick, ...(thickMap ? { thicknessTexture: thickMap } : {}) };
  if (Object.keys(extensions).length) out.extensions = extensions;
  return out;
}
