// How a layer of a drawing lies on what is below it: covering it, or lighting, darkening or colouring it. A drawing with such layers is drawn by itself,
// its layers one after another, each as a picture of its own; what they do to the light behind comes to two numbers a colour, what is added to it and
// how much of it is left, which is what drawings with effects are laid over a picture with (gpencilfx.js).
import { layerHidden } from './gpencildata.js';
import { shownEffects } from './gpencilfx.js';

export const LAYER_BLENDS = [['REGULAR', 'Regular', '보통'], ['HARDLIGHT', 'Hard Light', '하드 라이트'], ['ADD', 'Add', '더하기'], ['SUBTRACT', 'Subtract', '빼기'], ['MULTIPLY', 'Multiply', '곱하기'], ['DIVIDE', 'Divide', '나누기']];
export const BLEND_IDS = LAYER_BLENDS.map(([id]) => id);
const blends = (layer) => Boolean(layer.blend) && layer.blend !== 'REGULAR' && BLEND_IDS.includes(layer.blend);
/** A faint layer is made whole first: its strokes hide each other as if it were not faint. Drawings from before that knew no strength of points keep their look. */
const faint = (data, layer) => Boolean(data.pointOpacity) && (layer.opacity ?? 1) < 1;
const alone = (data, layer) => blends(layer) || faint(data, layer);
/** Whether a drawing has layers that are drawn as pictures of their own. */
export const hasBlends = (obj) => obj?.type === 'GPENCIL' && (obj.data?.layers ?? []).some((l) => alone(obj.data, l) && l.strokes.length > 0 && !layerHidden(obj.data, l));
/** Whether a drawing is drawn by itself and laid over the rest: it has effects, or layers that do more than cover. */
export const standsApart = (doc, obj, options) => obj.type === 'GPENCIL' && (hasBlends(obj) || shownEffects(doc, obj, options).length > 0);

/** The pictures a drawing is made of, the lowest first: { layers (names), mode, opacity }. Layers that only cover are one picture as long as they follow each other. */
export function layerSets(data) {
  const sets = [];
  for (const l of data.layers) {
    if (layerHidden(data, l)) continue;
    const last = sets.at(-1);
    if (alone(data, l)) sets.push({ layers: [l.name], mode: blends(l) ? l.blend : 'REGULAR', opacity: l.opacity ?? 1, alone: true });
    else if (last && !last.alone) last.layers.push(l.name); else sets.push({ layers: [l.name], mode: 'REGULAR', opacity: 1 });
  }
  return sets;
}
/** A drawing's data with those layers drawn in full: how strong they are counts when they are laid down. */
export const inFull = (data) => ({ ...data, layers: data.layers.map((l) => (alone(data, l) ? { ...l, opacity: 1 } : l)) });
/**
 * What of some parts (gpencilMeshes) belongs to one picture: [part, true where it only hides what is behind it]. Where strokes lie at their own depth, those of
 * lower layers hide what is behind them, however clear they are.
 */
export function partsOfSet(parts, data, set) {
  const sets = layerSets(data);
  const below = data.depthOrder === '2D' ? new Set() : new Set(sets.slice(0, Math.max(0, sets.findIndex((s) => s.layers[0] === set.layers[0]))).flatMap((s) => s.layers));
  return parts.flatMap((p) => (set.layers.includes(p.layer?.name) ? [[p, false]] : below.has(p.layer?.name) ? [[p, true]] : []));
}

/** The most a thing is divided by next to nothing. */
export const MOST = 65504;
/** One colour of what is there, as { added, left }, under a layer's colour (times its cover) and its cover. */
export function layOn(mode, opacity, added, left, ink, cover) {
  const t = cover * opacity;
  if (mode === 'ADD') return [added + ink * t, left];
  if (mode === 'SUBTRACT') return [added - ink * t, left];
  let [f, more] = [1 - t, 0];
  if (mode === 'MULTIPLY') f += ink * opacity;
  else if (mode === 'DIVIDE') f = 1 / Math.max(1 / MOST, 1 - ink * t);
  else if (mode === 'HARDLIGHT') { const low = ink < 0.5; f += t * (low ? 2 * (1 - ink) : 2 * ink); more = low ? t * (2 * ink - 1) : 0; } else more = ink * opacity;
  return [added * f + more, left * f];
}
/** A drawing's layers as one picture for effects and `onto`. `lights`: the picture of each set, { width, height, data } with colours times their cover. */
export function layersTogether(sets, lights) {
  const { width, height } = lights[0];
  const out = { width, height, color: new Float32Array(width * height * 3), reveal: new Float32Array(width * height * 3).fill(1) };
  sets.forEach(({ mode, opacity }, n) => {
    const { data } = lights[n];
    for (let i = 0; i < width * height; i++) {
      const cover = Math.min(1, data[i * 4 + 3]);
      if (cover > 0) for (let k = 0; k < 3; k++) [out.color[i * 3 + k], out.reveal[i * 3 + k]] = layOn(mode, opacity, out.color[i * 3 + k], out.reveal[i * 3 + k], data[i * 4 + k], cover);
    }
  });
  return out;
}
