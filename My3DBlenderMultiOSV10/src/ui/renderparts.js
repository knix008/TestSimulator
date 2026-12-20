// A render made of several: each view layer on its own, put together by the compositor, and each view of a stereo camera or a row of cameras.
import { layerDocument, renderedLayers } from '../core/viewlayers.js';
import { otherScenes } from './otherscenes.js';
import { regionPixels } from '../core/renderregion.js';
import { pairSize, renderedViews, stereoPicture, viewDocument } from '../core/views.js';

/** What a render draws: [{ view, layers: [documents, one a view layer] }]. */
export function renderPlan(doc) {
  const layers = renderedLayers(doc);
  return renderedViews(doc).map((view) => { const seen = viewDocument(doc, view); return { view, doc: seen, layers: [...layers.map((l) => layerDocument(seen, l)), ...otherScenes(doc).map((d) => viewDocument(d, view))] }; });
}
export const isPlain = (plan) => plan.length === 1 && !plan[0].view && plan[0].layers.length === 1;
/** A view layer's own part is drawn without the compositor, which waits for all of them. */
export const partDocument = (doc) => ({ ...doc, compositorEnabled: false });

/** The view layers of one view together: what the first draws, with every one under its name for the Render Layers nodes. */
export function joinLayers(documents, results) {
  const [first] = results;
  const layers = Object.fromEntries(documents.map((d, i) => [d._part ?? d.activeViewLayer, { image: results[i].linear, passes: results[i].passes }]));
  return { image: first.linear, passes: { ...first.passes, layers } };
}

/**
 * The pictures of all views as one result: that of the first, with `views` ([{ name, suffix, result }]) and, for a stereo pair, the two in one
 * picture as it is to be shown.
 */
export function joinViews(doc, views) {
  const one = { ...views[0].result, files: views.flatMap((v) => (v.result.files ?? []).map((f) => ({ ...f, suffix: v.suffix }))) };
  const words = (key) => [...new Set(views.map((v) => v.result[key]).filter(Boolean))].join('\n') || undefined;
  const joined = { ...one, notice: words('notice'), warning: words('warning') ?? null, views: views.map(({ name, suffix, result }) => ({ name, suffix, result: { ...result, files: [] } })) };
  return asPair(joined, doc.render.multiview);
}
/** A result shown as its stereo pair, when there is one; the settings may change after the render. */
export function asPair(result, settings) {
  const { views } = result;
  if (views?.length !== 2 || settings?.format !== 'STEREO_3D') return result;
  const [l, r] = views.map((v) => ({ width: v.result.width, height: v.result.height, rgba: v.result.display }));
  const pair = stereoPicture(l, r, settings.stereo);
  return { ...result, width: pair.width, height: pair.height, display: pair.rgba, paired: true, turns: settings.stereo?.display === 'TIMESEQUENTIAL' ? [l, r] : null };
}
/** How large the saved picture is. */
export function outputSize(doc) {
  const r = doc.render;
  const k = (r.percent ?? 100) / 100;
  let [w, h] = [Math.max(1, Math.round(r.width * k)), Math.max(1, Math.round(r.height * k))];
  const part = r.useCropBorder ? regionPixels(r, w, h) : null;
  if (part) [w, h] = [part[2] - part[0], part[3] - part[1]];
  const m = r.multiview;
  return m?.enabled && m.format === 'STEREO_3D' && m.output === 'STEREO_3D' && renderedViews(doc).length === 2 ? pairSize(w, h, m.stereo) : [w, h];
}
/** The pictures a result is saved as: one, or one for each view with its name's ending. `beat`: which of a pair comes now where they take turns, as in a film. */
export function savedPictures(doc, result, beat = null) {
  const m = doc.render.multiview;
  if (!result.views) return [{ suffix: '', result }];
  const turns = m?.stereo?.display === 'TIMESEQUENTIAL';
  if (m?.format === 'STEREO_3D' && m.output === 'STEREO_3D' && result.views.length === 2 && !(turns && beat === null)) return [{ suffix: '', result: turns ? result.views[beat % 2].result : asPair(result, m) }];
  return result.views.map((v) => ({ suffix: v.suffix, result: v.result }));
}
