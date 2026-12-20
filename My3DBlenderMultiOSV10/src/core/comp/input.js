// Where pictures come into the compositor: the document's images, its textures, and the mattes hidden in a render's cryptomatte layers.
import { cryptoHash } from '../passes.js';
import { findTexture, textureSampler } from '../textures.js';
import { MATTE_KINDS as KINDS, mattePicture, nodeMatte, nodePass, passSockets } from './imagelayers.js';
import { layerPasses } from './renderlayers.js';
import { LINEAR, frameOf, frameThere, pictureOf } from './footage.js';
import { N, P, V, blank, greyPicture, isPicture, make, realize, uprightFrame, screen } from './kit.js';

const seen = new WeakMap();
/** An image of the document as linear light, its colours times its alpha. Kept for as long as the decoded image is. */
function linearImage(entry) {
  if (entry.data && !entry.straight) return entry;
  if (entry.data) {
    if (!seen.has(entry.data)) seen.set(entry.data, make(entry, (d) => { d.set(entry.data); for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i + 3] !== 1) for (let c = 0; c < 3; c++) d[i + c] *= d[i + 3]; }));
    return seen.get(entry.data);
  }
  if (!seen.has(entry.rgba)) seen.set(entry.rgba, make(entry, (d) => { const { rgba } = entry; for (let i = 0; i < d.length; i += 4) { const a = rgba[i + 3] / 255; for (let c = 0; c < 3; c++) d[i + c] = LINEAR[rgba[i + c]] * a; d[i + 3] = a; } }));
  return seen.get(entry.rgba);
}
const straight = (img) => make(img, (d) => { for (let i = 0; i < d.length; i += 4) { const a = img.data[i + 3]; for (let c = 0; c < 3; c++) d[i + c] = a ? img.data[i + c] / a : img.data[i + c]; d[i + 3] = a; } });
export const alphaOf = (img) => greyPicture(img.width, img.height, (x, y, o) => img.data[o + 3]);

/** The number a name, or an id written as <number>, has in a cryptomatte layer. */
const matteNumber = (word) => { const m = /^<(.+)>$/.exec(word); return m ? Math.fround(parseFloat(m[1])) : cryptoHash(word); };
/** What cryptomatte layers say: the picture inside the named things, how much of each pixel they cover, and a picture of the ids to pick from. */
function cryptoResult(image, layers, matteId) {
  const wanted = new Set(String(matteId ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(matteNumber));
  const frame = uprightFrame(layers[0]);
  const ranks = layers.map((l) => realize(l, frame));
  const { width: w, height: h } = frame;
  const matte = blank(w, h);
  const pick = blank(w, h);
  const word = new Uint32Array(1);
  const real = new Float32Array(word.buffer);
  for (let i = 0; i < w * h * 4; i += 4) {
    let share = 0;
    for (const { data } of ranks) { if (wanted.has(data[i])) share += data[i + 1]; if (wanted.has(data[i + 2])) share += data[i + 3]; }
    matte.data[i] = matte.data[i + 1] = matte.data[i + 2] = share; matte.data[i + 3] = 1;
    real[0] = ranks[0].data[i];
    pick.data[i] = real[0]; pick.data[i + 1] = ((word[0] << 8) >>> 0) / 0xffffffff; pick.data[i + 2] = ((word[0] << 16) >>> 0) / 0xffffffff; pick.data[i + 3] = 1;
  }
  matte.grey = true;
  if (frame.place) matte.place = pick.place = frame.place;
  const from = isPicture(image) ? realize(image, frame).data : null;
  const inside = make(frame, (d) => { for (let i = 0; i < d.length; i++) d[i] = (from ? from[i] : image[i & 3]) * matte.data[i & ~3]; });
  if (frame.place) inside.place = frame.place;
  return { Image: inside, Matte: matte, Pick: pick };
}
const NOTHING = { Matte: 0, Pick: [0, 0, 0, 0] };
// Without a wire the picture is the one the mattes belong to.
const crypto = (bl, en, ko, inputs, layersOf, extra) => ({
  en, ko, cat: 'Keying', kinds: ['COMPOSITOR'], bl, comp: 'OWN', inputs, outputs: [P('Image'), V('Matte'), P('Pick')], ...extra,
  run: (input, node, ctx) => { const image = input('Image') ?? (node.values.from === 'IMAGE' ? mattePicture(node, ctx) : layerPasses(node, ctx).render) ?? [0, 0, 0, 1]; const layers = layersOf(input, node, ctx).filter(isPicture); return layers.length ? cryptoResult(image, layers, node.values.matteId) : { Image: image, ...NOTHING }; },
});
const rank = (i) => `Crypto ${String(i).padStart(2, '0')}`;

export function inputNodes() {
  return {
    CMP_IMAGE: {
      en: 'Image', ko: '이미지', cat: 'Input', kinds: ['COMPOSITOR'], bl: 'CompositorNodeImage', comp: 'OWN', inputs: [], outputs: [P('Image'), V('Alpha')],
      // `clip` in place of an image: a film or numbered pictures, shown from frame_start on.
      props: { image: null, clip: '', frame_duration: 100, frame_start: 1, frame_offset: 0, use_cyclic: false, use_auto_refresh: true, use_straight_alpha_output: false, layer: '', view: 'ALL' }, flags: ['use_cyclic', 'use_auto_refresh', 'use_straight_alpha_output'],
      fields: { frame_duration: { kind: 'int', min: 1 }, frame_start: { kind: 'int' }, frame_offset: { kind: 'int' } },
      sockets: (node, all) => (node.values?.passes?.length ? { inputs: [], outputs: passSockets(node.values.passes) } : all),
      shows: (node, key) => (/^frame_|cyclic|refresh/.test(key) ? Boolean(node.values?.clip) : key !== 'image' || !node.values?.clip),
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        if (v.passes?.length) {
          const out = {};
          const main = v.passes.some(([name]) => name === 'Combined') ? 'Combined' : 'Image';
          for (const [name] of v.passes) Object.defineProperty(out, name, { enumerable: true, get: () => { const p = nodePass(node, name, ctx) ?? [0, 0, 0, 0]; return name === main && v.use_straight_alpha_output && isPicture(p) ? straight(p) : p; } });
          Object.defineProperty(out, 'Alpha', { enumerable: true, configurable: true, get: () => { const p = nodePass(node, main, ctx); return p ? alphaOf(p) : 0; } });
          return out;
        }
        const entry = v.clip ? null : ctx.images?.[v.image];
        const img = v.clip ? pictureOf(ctx, v.clip, frameThere(v, frameOf(ctx))) : entry?.data || entry?.rgba ? linearImage(entry) : null;
        if (!img) return { Image: [0, 0, 0, 0], Alpha: 0 };
        return { Image: v.use_straight_alpha_output ? straight(img) : img, Alpha: alphaOf(img) };
      },
    },
    // The document's textures, over the frame: −1…1 both ways.
    CMP_TEXTURE: {
      en: 'Texture', ko: '텍스처', cat: 'Input', kinds: ['COMPOSITOR'], bl: 'CompositorNodeTexture', comp: 'OWN', inputs: [N('Offset', [0, 0, 0]), N('Scale', [1, 1, 1])], outputs: [V('Value'), P('Color')], props: { texture: '' },
      run: (input, node, ctx) => {
        const at = textureSampler(ctx.doc ?? {}, ctx.images ?? null, node.values.texture);
        if (!at) return { Value: 0, Color: [0, 0, 0, 0] };
        // A picture's and a ramp's colours bring their own alpha, the rest is as strong as it is bright.
        const block = findTexture(ctx.doc ?? {}, node.values.texture);
        const own = block?.type === 'IMAGE' || block?.ramp?.use;
        const first = (v, def) => (Array.isArray(v) ? v : def);
        const [offset, scale] = [first(input('Offset'), [0, 0, 0]), first(input('Scale'), [1, 1, 1])];
        const { width: w, height: h } = screen(ctx);
        const value = blank(w, h);
        value.grey = true;
        const colour = make(screen(ctx), (d) => {
          for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
            const t = at(((2 * x + 1) / w - 1 + offset[0]) * scale[0], (1 - (2 * y + 1) / h + offset[1]) * scale[1], offset[2] * scale[2]);
            value.data[o] = value.data[o + 1] = value.data[o + 2] = own ? t.a : t.tin; value.data[o + 3] = 1;
            d[o] = t.r; d[o + 1] = t.g; d[o + 2] = t.b; d[o + 3] = value.data[o];
          }
        });
        return { Value: value, Color: colour };
      },
    },
    CMP_CRYPTOMATTE: crypto('CompositorNodeCryptomatteV2', 'Cryptomatte', '크립토매트', [{ ...P('Image'), def: undefined }], (input, node, ctx) => {
      const v = node.values;
      if (v.from === 'IMAGE') return nodeMatte(node, ctx);
      const { passes } = layerPasses(node, ctx);
      return [0, 1, 2].map((i) => passes?.light?.[`${KINDS[v.source] ?? KINDS.OBJECT}0${i}`]);
    }, { props: { from: 'RENDER', source: 'OBJECT', matteId: '', scene: '', layer: '', image: null, matte: '', view: 'ALL' }, options: { from: ['RENDER', 'IMAGE'], source: Object.keys(KINDS) }, shows: (node, key) => key !== 'source' || node.values?.from !== 'IMAGE' }),
    // The layers wired in one by one, as many as there are.
    CMP_CRYPTOMATTE_LEGACY: crypto('CompositorNodeCryptomatte', 'Cryptomatte (Legacy)', '크립토매트 (이전 방식)', [P('Image', [0, 0, 0, 1])], (input, node) => Array.from({ length: node.values.layers ?? 3 }, (_, i) => input(rank(i))),
      { props: { layers: 3, matteId: '' }, fields: { layers: { kind: 'int', min: 1, max: 16 } }, sockets: (node, all) => ({ inputs: [...all.inputs, ...Array.from({ length: Math.max(1, Math.round(node.values?.layers ?? 3)) }, (_, i) => P(rank(i), [0, 0, 0, 1]))], outputs: all.outputs }) }),
  };
}
