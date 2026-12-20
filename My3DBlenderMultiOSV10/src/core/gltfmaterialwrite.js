// A material's node tree as a glTF material: what each input of its surface shows is followed back to a picture, a factor and the place it is taken from.
// Pictures that a file wants in one (metal and rough, say) and that are apart here are put together when their dots are at hand.
import { OUTPUT_GROUP } from './gltfmaterials.js';
import { liveGraph, nodeSockets } from './nodes.js';

const FIELDS = {
  'Base Color': 'baseColor', Metallic: 'metallic', Roughness: 'roughness', IOR: 'ior', Specular: 'specular', Transmission: 'transmission', Alpha: 'alpha', Emission: 'emission', 'Emission Strength': 'emissionStrength',
  'Coat Weight': 'coat', 'Coat Roughness': 'coatRoughness', 'Sheen Weight': 'sheen', 'Sheen Roughness': 'sheenRoughness', 'Sheen Tint': 'sheenTint', Anisotropic: 'anisotropic', 'Anisotropic Rotation': 'anisotropicRotation',
};
const CHANNEL = { Red: 'R', Green: 'G', Blue: 'B' };
const near = (a, b) => Math.abs(a - b) < 1e-6;
const three = (v) => (Array.isArray(v) ? v.slice(0, 3) : [v, v, v]);
const one = (v) => (Array.isArray(v) ? (v[0] + v[1] + v[2]) / 3 : v);

/**
 * What an input shows: { value } for a plain one; { tex, channel, factor, uv… } for a picture times a factor; { color: layer } marks a mesh's own colours mixed in.
 * null when it is made in a way a file has no words for.
 */
function follower(graph) {
  const by = new Map(graph.nodes.map((n) => [n.id, n]));
  const wire = (node, name) => { const l = graph.links.find((x) => x.to === node.id && x.in === name && !x.muted); const from = l && by.get(l.from); if (!from) return null; return from.type === 'REROUTE' ? wire(from, 'Input') : { node: from, out: l.out }; };
  const plain = (node, name) => node.values?.[name] ?? nodeSockets(node).inputs.find((s) => s.name === name)?.def;
  const scaled = (x, k) => (x.tex || x.vertex ? { ...x, factor: Array.isArray(x.factor) || Array.isArray(k) ? three(x.factor).map((v, i) => v * three(k)[i]) : x.factor * k } : { value: Array.isArray(x.value) || Array.isArray(k) ? three(x.value).map((v, i) => v * three(k)[i]) : x.value * k });
  const times = (a, b) => {
    if (!a || !b) return null;
    if (b.tex || b.vertex ? !(a.tex || a.vertex) : false) return times(b, a);
    if (!b.tex && !b.vertex) return scaled(a, b.value);
    // A picture times the mesh's own colours.
    if (a.tex && b.vertex && !b.tex) return scaled({ ...a, vertex: b.vertex }, b.factor);
    if (b.tex && a.vertex && !a.tex) return scaled({ ...b, vertex: a.vertex }, a.factor);
    return null;
  };
  const source = ({ node, out }, depth) => {
    if (depth > 40) return null;
    const v = node.values ?? {};
    const input = (name) => follow(node, name, depth + 1);
    switch (node.type) {
      case 'TEX_IMAGE': return v.image ? { tex: node, channel: out === 'Alpha' ? 'A' : 'RGB', factor: 1 } : null;
      case 'VERTEX_COLOR': return { vertex: { layer: v.layer_name || '' }, channel: out === 'Alpha' ? 'A' : 'RGB', factor: 1 };
      case 'ATTRIBUTE': return (v.attribute_type ?? 'GEOMETRY') === 'GEOMETRY' && v.attribute_name ? { vertex: { layer: v.attribute_name }, channel: out === 'Alpha' ? 'A' : 'RGB', factor: 1 } : null;
      case 'SEPARATE_COLOR': case 'SEPARATE_RGB': { const x = input('Color'); if (!x || !CHANNEL[out]) return null; if (!x.tex && !x.vertex) return { value: three(x.value)['RGB'.indexOf(CHANNEL[out])] }; return x.channel === 'RGB' ? { ...x, channel: CHANNEL[out], factor: Array.isArray(x.factor) ? x.factor['RGB'.indexOf(CHANNEL[out])] : x.factor } : null; }
      case 'RGB': return { value: three(v.Color ?? v.color ?? [0.5, 0.5, 0.5]) };
      case 'VALUE': return { value: v.Value ?? v.value ?? 0.5 };
      case 'MATH': {
        const [a, b] = [input('A'), input('B')];
        if (!a || !b) return null;
        const simple = (x) => !x.tex && !x.vertex;
        if (v.operation === 'MULTIPLY') return times(a, b);
        if (v.operation === 'DIVIDE' && simple(b) && b.value) return scaled(a, 1 / b.value);
        // 1 - (x < c): cut out. (x > c) too.
        if (v.operation === 'SUBTRACT' && simple(a) && near(one(a.value), 1) && b.below != null) return { ...b, below: null, cutoff: b.below };
        if (v.operation === 'LESS_THAN' && simple(b) && !simple(a)) return { ...a, below: one(b.value) };
        if (v.operation === 'GREATER_THAN' && simple(b) && !simple(a)) return { ...a, cutoff: one(b.value) };
        if (v.operation === 'ROUND' && !simple(a)) return { ...a, cutoff: 0.5 };
        // k + (1 - k) and the like: how strong a shade is, or what thickness is added.
        if (v.operation === 'ADD' && simple(b) && !simple(a)) return { ...a, add: (a.add ?? 0) + one(b.value) };
        if (v.operation === 'ADD' && simple(a) && !simple(b)) return { ...b, add: (b.add ?? 0) + one(a.value) };
        if (v.operation === 'SUBTRACT' && simple(a) && !simple(b)) return { ...b, flipped: one(a.value), inner: one(b.factor), factor: 1 };
        return null;
      }
      case 'MIX': case 'MIX_RGB': {
        const [f, a, b] = [plain(node, node.type === 'MIX' ? 'Factor' : 'Fac') ?? 0.5, input(node.type === 'MIX' ? 'A' : 'Color1'), input(node.type === 'MIX' ? 'B' : 'Color2')];
        return v.blend_type === 'MULTIPLY' && near(one(f), 1) && !wire(node, node.type === 'MIX' ? 'Factor' : 'Fac') ? times(a, b) : null;
      }
      default: return null;
    }
  };
  const follow = (node, name, depth = 0) => {
    const from = wire(node, name);
    if (from) return source(from, depth);
    const value = plain(node, name);
    return value == null ? null : { value };
  };
  /** Where a picture is taken from: its UV map and its transform, and how it goes on outside. */
  const place = (tex) => {
    const out = { wrapS: 10497, wrapT: 10497, uv: null, transform: null };
    const wrap = { EXTEND: 33071, CLIP: 33071, MIRROR: 33648, REPEAT: 10497 }[tex.values.extension] ?? 10497;
    out.wrapS = out.wrapT = wrap;
    let at = wire(tex, 'Vector');
    if (at?.node.type === 'COMBINE_XYZ') {
      const parts = ['X', 'Y'].map((axis) => { const w = wire(at.node, axis); if (w?.node.type !== 'MATH') return { way: wrap, from: w }; return { way: { PINGPONG: 33648, WRAP: 10497 }[w.node.values.operation] ?? wrap, from: wire(w.node, 'A') }; });
      [out.wrapS, out.wrapT] = parts.map((p) => p.way);
      const apart = parts[0].from?.node;
      at = apart?.type === 'SEPARATE_XYZ' ? wire(apart, 'Vector') : null;
    }
    if (at?.node.type === 'MAPPING') {
      const [l, r, s] = [plain(at.node, 'Location') ?? [0, 0, 0], plain(at.node, 'Rotation') ?? [0, 0, 0], plain(at.node, 'Scale') ?? [1, 1, 1]];
      const as = ([x, y], turn, [sx, sy]) => ({ offset: [x - Math.sin(turn) * sy, 1 - y - Math.cos(turn) * sy].map((v) => (Math.abs(v) < 1e-7 ? 0 : v)), rotation: turn, scale: [sx, sy] });
      const kind = at.node.values.vector_type ?? 'POINT';
      if (kind === 'TEXTURE') {
        // The way back: turned first, then sized, which a file can only say for one size.
        const [c, n, k] = [Math.cos(r[2]), Math.sin(r[2]), 1 / (s[0] || 1)];
        out.transform = as([-(c * l[0] + n * l[1]) * k, -(c * l[1] - n * l[0]) * k], -r[2], [k, k]);
        out.odd = !near(s[0], s[1]);
      } else out.transform = as(kind === 'POINT' ? l : [0, 0], r[2], s);
      at = wire(at.node, 'Vector');
    }
    if (at?.node.type === 'UV_MAP') out.uv = at.node.values.uv_map || null;
    return out;
  };
  return { follow, wire, place, plain };
}

/**
 * A writer of materials. `pictures`: { index(imageId | { make: rgba picture, name }, sampler) → texture number or null, pixels(imageId) → { width, height, rgba } or null }.
 * Returns material(m, uvNames) → { json, colors: [layers the surface takes from the mesh] }. `note(text)`: what could not be said.
 */
export function materialWriter(doc, { pictures, note, use }) {
  return (m, uvNames = ['UVMap']) => {
    const graph = m.useNodes && m.nodes ? liveGraph(m.nodes) : null;
    const colors = [];
    const out = { name: m.name, doubleSided: !m.backfaceCulling };
    if (m.customProps && Object.keys(m.customProps).length && pictures.extras) out.extras = structuredClone(m.customProps);
    const { follow, wire, place, plain } = graph ? follower(graph) : {};
    const output = graph?.nodes.find((n) => n.type === 'OUTPUT_MATERIAL');
    const say = (what) => note(`Material ${m.name}: ${what}`);
    const extensions = {};
    const extension = (name, value) => { extensions[name] = value; use(name); };
    const info = (x, more = {}) => {
      if (!x?.tex) return null;
      const at = place(x.tex);
      const index = pictures.index(x.tex.values.image, { wrapS: at.wrapS, wrapT: at.wrapT, closest: x.tex.values.interpolation === 'Closest' });
      if (index == null) return null;
      const set = Math.max(0, at.uv ? uvNames.indexOf(at.uv) : 0);
      if (at.odd) say('a texture sized differently each way after it is turned cannot be written as it is');
      const texture = { index, ...(set ? { texCoord: set } : {}), ...more };
      if (at.transform) { use('KHR_texture_transform'); texture.extensions = { KHR_texture_transform: { offset: at.transform.offset, ...(at.transform.rotation ? { rotation: at.transform.rotation } : {}), ...(at.transform.scale.some((s) => s !== 1) ? { scale: at.transform.scale } : {}) } }; }
      return texture;
    };
    const finish = () => { if (Object.keys(extensions).length) out.extensions = extensions; return { json: out, colors }; };
    /** The same picture, laid the same way, whichever of its channels is taken. */
    const sameSource = (a, b) => a?.tex && b?.tex && a.tex.values.image === b.tex.values.image && JSON.stringify(place(a.tex)) === JSON.stringify(place(b.tex));
    /** One picture whose channels are what the parts show: { R: part, … }. Its own when they are there already; else a new one. */
    const joined = (parts, name) => {
      const list = Object.entries(parts).filter(([, p]) => p?.tex);
      if (!list.length) return null;
      const [, first] = list[0];
      if (list.every(([c, p]) => p.channel === c && sameSource(p, first) && p.flipped == null)) return info(first);
      const layers = list.map(([c, p]) => [c, p, pictures.pixels(p.tex.values.image)]);
      if (layers.some(([, , px]) => !px)) { const fits = list.filter(([c, p]) => p.channel === c); say(`${list.map(([, p]) => p.tex.values.image && doc.images?.find((i) => i.id === p.tex.values.image)?.name).join(', ')} could not be put together into one picture`); return fits.length ? info(fits[0][1]) : null; }
      const [width, height] = [Math.max(...layers.map((l) => l[2].width)), Math.max(...layers.map((l) => l[2].height))];
      const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
      for (const [c, p, px] of layers) {
        const [to, from] = ['RGBA'.indexOf(c), 'RGBA'.indexOf(p.channel)];
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const at = (Math.floor((y * px.height) / height) * px.width + Math.floor((x * px.width) / width)) * 4;
          const v = p.channel === 'RGB' ? (px.rgba[at] + px.rgba[at + 1] + px.rgba[at + 2]) / 3 : px.rgba[at + from];
          rgba[(y * width + x) * 4 + to] = p.flipped != null ? 255 * p.flipped - v * p.inner : v;
        }
      }
      const at = place(first.tex);
      const index = pictures.index({ name, make: { width, height, rgba } }, { wrapS: at.wrapS, wrapT: at.wrapT, closest: first.tex.values.interpolation === 'Closest' });
      const like = info(first);
      return index == null ? null : { ...like, index };
    };
    const factorOf = (x, none) => (x ? (x.tex || x.vertex ? x.factor : x.value) : none);

    const top = output && wire(output, 'Surface')?.node;
    if (graph && !top) { out.pbrMetallicRoughness = { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0 }; return finish(); }
    let bsdf = top?.type === 'BSDF_PRINCIPLED' ? top : null;
    // Light of its own to the camera alone: an unlit surface; a plain Emission or Background-like one as well.
    const glowing = (node, depth = 0) => {
      if (!node || depth > 6) return null;
      if (node.type === 'EMISSION') return { color: follow(node, 'Color'), alpha: { value: 1 } };
      if (node.type !== 'MIX_SHADER') return null;
      const [a, b] = [wire(node, 'Shader 1')?.node, wire(node, 'Shader 2')?.node];
      const path = wire(node, 'Fac');
      const inner = glowing(b, depth + 1);
      if (path?.node.type === 'LIGHT_PATH') return inner;
      return a?.type === 'TRANSPARENT' && inner ? { ...inner, alpha: follow(node, 'Fac') ?? { value: 1 } } : null;
    };
    const glow = !bsdf && graph ? glowing(top) : null;
    if (!bsdf && !glow && graph) { bsdf = graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED') ?? null; say(bsdf ? 'only its Principled surface is written' : 'its surface has no words in glTF; its plain colours are written'); }
    const base = (name) => {
      if (!bsdf) { const v = m[FIELDS[name]]; return v == null ? null : { value: v }; }
      const got = follow(bsdf, name);
      if (!got && wire(bsdf, name)) { say(`what drives ${name} cannot be written`); return { value: plain(bsdf, name) ?? m[FIELDS[name]] }; }
      return got ?? (FIELDS[name] && m[FIELDS[name]] != null ? { value: m[FIELDS[name]] } : null);
    };

    // Colour, and what shows through it.
    const color = glow ? glow.color ?? { value: [1, 1, 1] } : base('Base Color') ?? { value: [0.8, 0.8, 0.8] };
    const alpha = glow ? glow.alpha : base('Alpha') ?? { value: 1 };
    if (color.vertex) colors.push(color.vertex.layer);
    const pbr = {};
    const seeThrough = alpha.tex || alpha.vertex ? alpha.factor : one(alpha.value);
    pbr.baseColorFactor = [...three(factorOf(color, [1, 1, 1])).map((x) => Math.max(0, Math.min(1, x))), Math.max(0, Math.min(1, seeThrough))];
    if (color.tex) {
      if (alpha.tex && !(alpha.channel === 'A' && sameSource(alpha, color))) {
        const [px, ax] = [pictures.pixels(color.tex.values.image), pictures.pixels(alpha.tex.values.image)];
        if (px && ax) {
          const rgba = new Uint8ClampedArray(px.rgba);
          const from = alpha.channel === 'RGB' ? 0 : 'RGBA'.indexOf(alpha.channel);
          for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) rgba[(y * px.width + x) * 4 + 3] = ax.rgba[(Math.floor((y * ax.height) / px.height) * ax.width + Math.floor((x * ax.width) / px.width)) * 4 + from];
          const at = place(color.tex);
          const like = info(color);
          const index = pictures.index({ name: `${m.name}-baseColor`, make: { width: px.width, height: px.height, rgba } }, { wrapS: at.wrapS, wrapT: at.wrapT, closest: color.tex.values.interpolation === 'Closest' });
          if (like && index != null) pbr.baseColorTexture = { ...like, index };
        } else say('the picture of its alpha is apart from the one of its colour');
      }
      pbr.baseColorTexture ??= info(color) ?? undefined;
      if (!pbr.baseColorTexture) delete pbr.baseColorTexture;
    } else if (alpha.tex) {
      const px = pictures.pixels(alpha.tex.values.image);
      if (alpha.channel === 'A' && !px) pbr.baseColorTexture = info(alpha);
      else if (px) {
        const rgba = new Uint8ClampedArray(px.rgba.length).fill(255);
        const from = alpha.channel === 'RGB' ? 0 : 'RGBA'.indexOf(alpha.channel);
        for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = px.rgba[i + from];
        const at = place(alpha.tex);
        const index = pictures.index({ name: `${m.name}-alpha`, make: { width: px.width, height: px.height, rgba } }, { wrapS: at.wrapS, wrapT: at.wrapT });
        const like = info(alpha);
        if (like && index != null) pbr.baseColorTexture = { ...like, index };
      }
    }
    if (alpha.cutoff != null) { out.alphaMode = 'MASK'; out.alphaCutoff = alpha.cutoff; }
    else if (alpha.tex || alpha.vertex || seeThrough < 1 - 1e-6) out.alphaMode = 'BLEND';
    out.pbrMetallicRoughness = pbr;
    if (glow) { Object.assign(pbr, { metallicFactor: 0, roughnessFactor: 0.9 }); extension('KHR_materials_unlit', {}); return finish(); }

    const note_ = graph?.nodes.find((n) => n.type === 'GROUP' && (n.group?.name === OUTPUT_GROUP || /^glTF (Material Output|Settings)/.test(n.group?.name ?? '')));
    const noted = (name) => (note_ ? follow(note_, name) : null);
    const [metal, rough] = [base('Metallic'), base('Roughness')];
    let dark = noted('Occlusion');
    let strength = 1;
    if (dark?.add != null) { strength = dark.factor; dark = { ...dark, factor: 1, add: null }; }
    const level = (x, none) => Math.max(0, Math.min(1, one(factorOf(x, none) ?? none)));
    pbr.metallicFactor = level(metal, 0);
    pbr.roughnessFactor = level(rough, 0.5);
    const pair = joined({ B: metal, G: rough, ...(dark?.tex && (sameSource(dark, metal) || sameSource(dark, rough)) ? { R: dark } : {}) }, `${m.name}-metallicRoughness`);
    if (pair) pbr.metallicRoughnessTexture = pair;
    if (dark?.tex) { const t = joined({ R: dark }, `${m.name}-occlusion`); if (t) out.occlusionTexture = { ...t, ...(strength !== 1 ? { strength } : {}) }; }

    const bump = (holder, name) => {
      const n = holder && wire(holder, name)?.node;
      if (!n) return null;
      if (n.type !== 'NORMAL_MAP') { say(`what drives ${name} cannot be written`); return null; }
      const x = follow(n, 'Color');
      const t = info(x);
      if (!t) return null;
      const k = one(plain(n, 'Strength') ?? 1);
      if (n.values.uv_map && !t.texCoord) { const set = uvNames.indexOf(n.values.uv_map); if (set > 0) t.texCoord = set; }
      return { ...t, ...(k !== 1 ? { scale: k } : {}) };
    };
    const normal = bump(bsdf, 'Normal');
    if (normal) out.normalTexture = normal;

    const [shine, power] = [base('Emission') ?? { value: [0, 0, 0] }, base('Emission Strength') ?? { value: 1 }];
    const amount = power.tex ? 1 : one(power.value ?? 1);
    if (power.tex) say('a picture of how strong it glows cannot be written');
    if (amount > 0 && (shine.tex || three(shine.value).some((x) => x > 0))) {
      const tint = three(factorOf(shine, [1, 1, 1]));
      // Its strength is kept as it is where colour and strength can both be said; else the brightest channel becomes one.
      const most = amount >= 1 && Math.max(...tint) <= 1 ? amount : Math.max(1, ...tint.map((x) => x * amount));
      out.emissiveFactor = tint.map((x) => (x * amount) / most);
      if (most > 1) extension('KHR_materials_emissive_strength', { emissiveStrength: most });
      const t = info(shine);
      if (t) out.emissiveTexture = t;
    }

    // ── extensions
    const numberOf = (x, none = 0) => (x?.tex || x?.vertex ? one(x.factor) : one(x?.value ?? none));
    const from = (x, channel, name) => (x?.tex ? joined({ [channel]: x }, `${m.name}-${name}`) : null);
    const coat = base('Coat Weight');
    if (coat?.tex || numberOf(coat) > 0) {
      const r = base('Coat Roughness');
      const both = coat?.tex && r?.tex ? joined({ R: coat, G: r }, `${m.name}-clearcoat`) : null;
      const ext = { clearcoatFactor: numberOf(coat), clearcoatRoughnessFactor: numberOf(r, 0.03) };
      const [a, b, n] = [both ?? from(coat, 'R', 'clearcoat'), both ?? from(r, 'G', 'clearcoatRoughness'), bump(bsdf, 'Coat Normal')];
      if (a) ext.clearcoatTexture = a;
      if (b && r?.tex) ext.clearcoatRoughnessTexture = b;
      if (n) ext.clearcoatNormalTexture = n;
      extension('KHR_materials_clearcoat', ext);
    }
    const fuzz = base('Sheen Weight');
    if (fuzz?.tex || numberOf(fuzz) > 0) {
      const [tint, r] = [base('Sheen Tint') ?? { value: [1, 1, 1] }, base('Sheen Roughness')];
      const ext = { sheenColorFactor: three(factorOf(tint, [1, 1, 1])).map((x) => x * (fuzz?.tex ? 1 : numberOf(fuzz))), sheenRoughnessFactor: numberOf(r, 0.5) };
      if (fuzz?.tex) say('a picture of its sheen weight cannot be written');
      const [a, b] = [info(tint), from(r, 'A', 'sheenRoughness')];
      if (a) ext.sheenColorTexture = a;
      if (b) ext.sheenRoughnessTexture = b;
      extension('KHR_materials_sheen', ext);
    }
    const clear = base('Transmission');
    if (clear?.tex || numberOf(clear) > 0) { const ext = { transmissionFactor: numberOf(clear) }; const t = from(clear, 'R', 'transmission'); if (t) ext.transmissionTexture = t; extension('KHR_materials_transmission', ext); }
    const ior = numberOf(base('IOR'), 1.5);
    if (!near(ior, 1.5)) extension('KHR_materials_ior', { ior });
    const fog = output && wire(output, 'Volume')?.node;
    const thick = noted('Thickness');
    if (thick?.tex || numberOf(thick) > 0 || (fog && clear)) {
      const ext = { thicknessFactor: numberOf(thick) };
      const t = from(thick, 'G', 'thickness');
      if (t) ext.thicknessTexture = t;
      if (fog && /^(VOLUME_ABSORPTION|VOLUME_PRINCIPLED|VOLUME_SCATTER)$/.test(fog.type)) {
        const density = one(plain(fog, 'Density') ?? 0);
        ext.attenuationColor = three(plain(fog, fog.type === 'VOLUME_PRINCIPLED' ? 'Absorption Color' : 'Color') ?? [1, 1, 1]);
        if (density > 0) ext.attenuationDistance = 1 / density;
      }
      extension('KHR_materials_volume', ext);
    }
    // A mirror level here is half the one there; the note on what a file should hold comes first.
    const [level_, tint, level2, tint2] = [base('Specular'), bsdf ? base('Specular Tint') : null, noted('Specular'), noted('Specular Color')];
    const own = level2 && (level2.tex || !near(one(level2.value), 1)) ? { ...level2, factor: level2.factor } : level_?.tex ? { ...level_, factor: one(level_.factor) * 2 } : { value: one(level_?.value ?? 0.5) * 2 };
    const dye = tint2 && (tint2.tex || three(tint2.value).some((x) => !near(x, 1))) ? tint2 : tint ?? { value: [1, 1, 1] };
    if (own.tex || !near(numberOf(own, 1), 1) || dye.tex || three(dye.value).some((x) => !near(x, 1))) {
      const ext = { specularFactor: Math.min(1, numberOf(own, 1)), specularColorFactor: three(factorOf(dye, [1, 1, 1])) };
      if (numberOf(own, 1) > 1) ext.specularColorFactor = ext.specularColorFactor.map((x) => x * numberOf(own, 1));
      const [a, b] = [from(own, 'A', 'specular'), info(dye)];
      if (a) ext.specularTexture = a;
      if (b) ext.specularColorTexture = b;
      extension('KHR_materials_specular', ext);
    }
    const brushed = brushedOf();
    if (brushed) extension('KHR_materials_anisotropy', brushed);
    const film = base('Thin Film Thickness');
    if (film?.tex || numberOf(film) > 0 || m.gltf?.iridescence?.factor > 0) {
      const [low, high] = film?.tex ? [film.add ?? 0, (film.add ?? 0) + one(film.factor)] : [m.gltf?.iridescence?.minimum ?? 100, numberOf(film)];
      const ext = { iridescenceFactor: m.gltf?.iridescence?.factor || 1, iridescenceIor: numberOf(base('Thin Film IOR'), 1.33), iridescenceThicknessMinimum: low, iridescenceThicknessMaximum: high };
      const t = from(film, 'G', 'iridescenceThickness');
      if (t) ext.iridescenceThicknessTexture = t;
      extension('KHR_materials_iridescence', ext);
    }
    if (m.gltf?.dispersion) extension('KHR_materials_dispersion', { dispersion: m.gltf.dispersion });
    return finish();

    /** How it is brushed: numbers, or the tree a picture of it is read by. */
    function brushedOf() {
      const name = 'Anisotropic';
      const at = bsdf && wire(bsdf, name);
      if (!at) { const a = numberOf(base(name)); return a > 0 ? { anisotropyStrength: a, anisotropyRotation: numberOf(base('Anisotropic Rotation')) * 2 * Math.PI } : null; }
      const turn = wire(bsdf, 'Anisotropic Rotation');
      const apart = at.node.type === 'MATH' ? wire(at.node, 'A') : at;
      const way = apart?.node.type === 'SEPARATE_XYZ' && wire(apart.node, 'Vector')?.node;
      const x = way?.type === 'VECTOR_MATH' && way.values.operation === 'MULTIPLY_ADD' ? follow(way, 'A') : null;
      const t = info(x);
      if (!t) { say('what drives Anisotropic cannot be written'); return null; }
      const add = turn?.node.type === 'MATH' && wire(turn.node, 'A')?.node;
      return { anisotropyStrength: at.node.type === 'MATH' ? one(plain(at.node, 'B') ?? 1) : 1, anisotropyRotation: add ? one(plain(add, 'B') ?? 0) : 0, anisotropyTexture: t };
    }
  };
}
