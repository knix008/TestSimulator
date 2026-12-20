// How the Movie Clip Editor looks at a clip, apart from any drawing: its zoom, what it is centred on, the curves of its graph and the order
// of its dopesheet. An editor gives itself to operators as ctx.clipView() with
//   state                       what the editor remembers: { zoom, pan, cursor, mode, view, range, scroll, lockSelection … }
//   size, picture, aspect       the region's [width, height]; the picture's; how wide a pixel of the picture is
//   toRegion([x, y])            from the picture's pixels to the region's, counted from the lower left corner; fromRegion the other way
//   chart                       the graph or dopesheet shown: { toRegion(frame, value), curves }, or null
//   pointer(), cursor()         places in the picture's pixels, or null
//   start(kind, settings)       begins a tool that follows the pointer
// `state.zoom` 1 shows the whole picture; a scale is how many pixels of the screen one of the picture takes.
import { markerAt, trackFrames } from './tracktools.js';

const LEAST = 0.1;
const MOST = 60;

/** The scale at which the whole picture just fits. */
export const fitScale = ({ size: [W, H], picture: [w, h], aspect = 1 }) => Math.min(W / w, H / (h / aspect)) || 1;
export const viewScale = (view) => fitScale(view) * view.state.zoom;
/** Zooms to a scale. The place `about`, in the region's pixels from its upper left corner, stays where it is; without it, the middle. */
export function setViewScale(view, scale, about = null) {
  const { state, size: [W, H] } = view;
  const zoom = Math.max(LEAST, Math.min(MOST, scale / fitScale(view)));
  const ratio = zoom / state.zoom;
  const [x, y] = about ?? [W / 2, H / 2];
  const [mx, my] = [W / 2 + state.pan[0], H / 2 + state.pan[1]];
  state.pan = [x - (x - mx) * ratio - W / 2, y - (y - my) * ratio - H / 2];
  state.zoom = zoom;
}
/** Where a place of the picture is in the region, from its upper left corner; an editor that bends or moves the picture says so itself. */
export const placeInView = (view, p) => {
  if (view.toRegion) { const [x, y] = view.toRegion(p); return [x, view.size[1] - y]; }
  const k = viewScale(view);
  const [w, h] = view.picture;
  return [view.size[0] / 2 + view.state.pan[0] + (p[0] - w / 2) * k, view.size[1] / 2 + view.state.pan[1] + ((p[1] - h / 2) * k) / (view.aspect ?? 1)];
};
/** Brings a place of the picture to the middle. */
export function centreView(view, place) {
  const [x, y] = placeInView(view, place);
  view.state.pan = [view.state.pan[0] + view.size[0] / 2 - x, view.state.pan[1] + view.size[1] / 2 - y];
}
/** Shows the whole picture: as large as fits, or at the largest of 1, 1/2, 1/4 … that does. */
export function frameAll(view, fit) {
  const k = fitScale(view);
  view.state.zoom = fit || k >= 1 ? 1 : 2 ** Math.floor(Math.log2(k) + 1e-9) / k;
  if (!fit && k >= 1) view.state.zoom = 1 / k;
  view.state.pan = [0, 0];
}
/** The box round places, or null without any. */
export const boxRound = (places) => (places.length ? [0, 1].map((k) => [Math.min(...places.map((p) => p[k])), Math.max(...places.map((p) => p[k]))]) : null);
/** Shows places of the picture: centred, and zoomed by halves or doubles so that they fit. */
export function frameSelected(view, places) {
  const box = boxRound(places);
  if (!box) return false;
  const [[x0, x1], [y0, y1]] = box;
  if (x1 - x0 > 0 && y1 - y0 > 0) setViewScale(view, 2 ** Math.floor(Math.log2(Math.min(view.size[0] / (x1 - x0), (view.size[1] * (view.aspect ?? 1)) / (y1 - y0))) + 1e-9));
  centreView(view, [(x0 + x1) / 2, (y0 + y1) / 2]);
  return true;
}

// ─────────────── the graph and the dopesheet

/** A track's lines in the graph: [{ axis, points: [[frame, value]…] }]. `errorAt(track, f)` gives how far the solve is off there. */
export function curvesOf(track, mode, errorAt = () => null) {
  const frames = trackFrames(track).filter((f) => !track.off?.[f]);
  if (mode === 'ERROR') return [{ axis: -1, points: frames.map((f) => [f, errorAt(track, f)]).filter(([, e]) => e != null) }];
  const first = track.points[frames[0]];
  return [0, 1].map((k) => ({ axis: k, points: frames.map((f) => (mode === 'POSITION' ? [f, track.points[f][k] - first[k]] : markerAt(track, f - 1) && [f, track.points[f][k] - track.points[f - 1][k]])).filter(Boolean) }));
}

export const DOPE_SORTS = ['NAME', 'LONGEST', 'TOTAL', 'AVERAGE_ERROR', 'START', 'END'];
/** The dopesheet's rows. `how`: { sort, invert, selected: only those that are, hidden: hidden ones too }. */
export function dopeRows(clip, { sort = 'NAME', invert = false, selected = false, hidden = false } = {}) {
  const list = clip.tracks.filter((x) => (hidden || !x.hide) && (!selected || x.sel));
  const longest = (x) => { let [best, run, last] = [0, 0, null]; for (const f of trackFrames(x)) { run = last === f - 1 ? run + 1 : 1; best = Math.max(best, run); last = f; } return best; };
  const error = (x) => clip.solve?.trackErrors?.[clip.solve.trackIds?.indexOf(x.id)] ?? -1;
  // The longest and the worst come first; what starts or ends first does.
  const worth = { LONGEST: longest, TOTAL: (x) => Object.keys(x.points).length, AVERAGE_ERROR: error, START: (x) => -(trackFrames(x)[0] ?? 0), END: (x) => -(trackFrames(x).at(-1) ?? 0) }[sort];
  const rows = worth ? list.map((x) => [worth(x), x]).sort((a, b) => b[0] - a[0]).map(([, x]) => x) : list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return invert ? rows.reverse() : rows;
}
