// The compositor's Denoise node: the neural denoiser with the helper passes, or the old smoothing that keeps edges.
// A network run takes longer than the compositor may wait. So the node asks `ctx.denoiser(request)`, which gives the finished picture or
// null when it is still to be made: `settleDenoise` makes what was asked for and runs the compositor again, until nothing is left.
import { PREFILTERS } from './denoise.js';

const isImage = (x) => Boolean(x?.width && x.data);
/** Only the numbers: a picture on the graphics card comes down here. */
const bare = (x) => x && { width: x.width, height: x.height, data: x.data };
const NODE_QUALITIES = ['FOLLOW_SCENE', 'HIGH', 'BALANCED', 'FAST'];

/** Normals as −1…1: the Normal pass holds them as colours, the denoising pass as they are. */
export function plainNormals(img) {
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) if (data[i] < -0.01 || data[i + 1] < -0.01 || data[i + 2] < -0.01) return img;
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = i % 4 === 3 ? data[i] : data[i] * 2 - 1;
  return { width: img.width, height: img.height, data: out };
}

/** The node's definition, over the one that only smoothed. */
export function denoiseNodes({ I, V, emptyImage, old }) {
  const inputs = [I('Image'), I('Albedo'), I('Normal')];
  return {
    CMP_DENOISE: {
      ...old, inputs: [...inputs, V('Strength', 0.1)],
      props: { method: 'NEURAL', use_hdr: true, prefilter: 'ACCURATE', quality: 'FOLLOW_SCENE' },
      options: { method: ['NEURAL', 'SMOOTH'], prefilter: PREFILTERS, quality: NODE_QUALITIES },
      flags: ['use_hdr'],
      shows: (node, key) => key === 'method' || node.values?.method === 'NEURAL',
      sockets: (node, spec) => ({ inputs: node.values?.method === 'NEURAL' ? inputs : [spec.inputs[0], spec.inputs[3]], outputs: spec.outputs }),
      run: (input, node, ctx, graph) => {
        const v = node.values ?? {};
        const color = input('Image') ?? emptyImage();
        // Where nothing can run the network (a script, a test), it smooths.
        if (v.method !== 'NEURAL' || !ctx.denoiser) return old.run((name) => input(name) ?? (name === 'Strength' ? 0.1 : undefined), node, ctx, graph);
        const wired = (name) => { const x = graph.links.some((l) => l.to === node.id && l.in === name) ? input(name) : null; return isImage(x) && x.width === color.width && x.height === color.height ? x : null; };
        const albedo = wired('Albedo');
        // The networks know normals only together with the albedo.
        const normal = albedo && wired('Normal');
        const quality = !v.quality || v.quality === 'FOLLOW_SCENE' ? denoiseSettings(ctx.doc?.render).quality : v.quality;
        return { Image: ctx.denoiser({ color: bare(color), albedo: bare(albedo), normal: normal && plainNormals(bare(normal)), hdr: v.use_hdr !== false, prefilter: v.prefilter ?? 'ACCURATE', quality }) ?? color };
      },
    },
  };
}

// ─────────────── settings

export const defaultDenoising = () => ({ method: 'NEURAL', passes: 'ALBEDO_NORMAL', prefilter: 'ACCURATE', quality: 'HIGH', device: 'CPU', viewport: { enabled: true, method: 'NEURAL', passes: 'ALBEDO', prefilter: 'FAST', quality: 'FAST', startSample: 1 } });
/** A document's denoiser settings. One from before there was a choice keeps the smoothing it was made with. */
export function denoiseSettings(render) {
  const base = defaultDenoising();
  const own = render?.denoising;
  return { ...base, ...(own ? {} : { method: 'SMOOTH' }), ...own, viewport: { ...base.viewport, ...own?.viewport } };
}

// ─────────────── the compositor waits for the denoiser

/** A short sum of what a request is made of, to find its answer again. */
export function requestKey({ color, albedo, normal, hdr, prefilter, quality }) {
  let [a, b] = [0x811c9dc5, 0x1b873593];
  for (const image of [color, albedo, normal]) {
    if (!image) { a = Math.imul(a ^ 7, 0x01000193); continue; }
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.length);
    for (let i = 0; i < words.length; i++) { a = Math.imul(a ^ words[i], 0x01000193); b = Math.imul(b + words[i] + (b >>> 15), 0x5bd1e995); }
    a = Math.imul(a ^ image.width, 0x01000193);
  }
  return `${a >>> 0}|${b >>> 0}|${hdr}|${prefilter}|${quality}`;
}

const answers = new Map();
const KEPT = 4;
/**
 * Runs `composite(denoiser)` until every picture its Denoise nodes ask for is made by `denoise(request)` (a promise). Answers are kept, so that a change
 * behind the node does not run the network again.
 */
export async function settleDenoise(composite, denoise) {
  const mine = new Map();
  for (let guard = 0; guard < 64; guard++) {
    // Only the first one asked for each time: what it is made of is done, while later ones may sit behind it.
    let asked = null;
    const out = composite((request) => {
      const key = requestKey(request);
      const had = mine.get(key) ?? answers.get(key);
      if (had) { mine.set(key, had); return had; }
      asked ??= { key, request };
      return null;
    });
    if (!asked) return out;
    const made = await denoise(asked.request);
    mine.set(asked.key, made);
    answers.set(asked.key, made);
    while (answers.size > KEPT) answers.delete(answers.keys().next().value);
  }
  throw new Error('The Denoise nodes did not settle');
}

/** Whether a compositor tree has a Denoise node that needs the network. */
export const wantsDenoiser = (graph) => Boolean(graph?.nodes.some((n) => (!n.muted && (n.type === 'CMP_DENOISE' || (n.type === 'CMP_DENOISE_V1' && n.values?.method === 'NEURAL'))) || (n.type === 'GROUP' && wantsDenoiser(n.group?.graph))));
