// The compositor's denoiser: a network that knows what noise looks like, helped by the colours and normals of the surfaces. It takes longer than the compositor may wait,
// so it asks `ctx.denoiser` and is run again once the picture is there (see settleDenoise in nodes-denoise.js).
import { PREFILTERS } from '../denoise.js';
import { denoiseSettings, plainNormals } from '../nodes-denoise.js';
import { B, N, P, areaNode, isPicture } from './kit.js';

const QUALITIES = ['FOLLOW_SCENE', 'HIGH', 'BALANCED', 'FAST'];
const bare = (p) => p && { width: p.width, height: p.height, data: p.data };

export function denoiseNodes({ types }) {
  return {
    CMP_DENOISE: areaNode('Denoise', '노이즈 제거', 'Filter', [P('Image'), P('Albedo', [1, 1, 1, 1]), N('Normal', [0, 0, 0]), B('HDR', 1)], [P('Image')], (img, get, node, ctx) => {
      const v = node.values ?? {};
      // Where nothing can run the network (a script, a test), it smooths.
      if (!ctx.denoiser) return types.CMP_DENOISE_V1.run((name) => (name === 'Image' ? img : undefined), { ...node, values: { method: 'SMOOTH', Strength: 0.1 } }, ctx, { links: [] });
      const picture = (name) => { const p = get.any(name); return isPicture(p) ? bare(p) : null; };
      const albedo = picture('Albedo');
      // The networks know normals only together with the albedo.
      const normal = albedo && picture('Normal');
      const quality = !v.quality || v.quality === 'FOLLOW_SCENE' ? denoiseSettings(ctx.doc?.render).quality : v.quality;
      return { Image: ctx.denoiser({ color: bare(img), albedo, normal: normal && plainNormals(normal), hdr: get('HDR') > 0.5, prefilter: v.prefilter ?? 'ACCURATE', quality }) ?? img };
    }, { bl: 'CompositorNodeDenoise', props: { prefilter: 'ACCURATE', quality: 'FOLLOW_SCENE' }, options: { prefilter: PREFILTERS, quality: QUALITIES } }),
  };
}
