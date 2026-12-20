// Several pictures of one scene: the two of a stereo camera, or one for each camera of a row; and how a stereo pair is shown as one picture.
//
//   doc.render.multiview   { enabled, format: 'STEREO_3D' | 'MULTIVIEW', output: 'INDIVIDUAL' | 'STEREO_3D', active, stereo: { display, anaglyph,
//                            interlace, swap, crosseyed, squeezed }, views: [{ name, suffix, use }] }
//   camera.data.stereo     { mode, pivot, distance, plane, spherical, poleMerge, poleFrom, poleTo }
//   doc._eye               the view a document is drawn from: { name, suffix, side } with side -1 left, 1 right, 0 a camera of its own
import { Matrix4 } from 'three';
import { v3 } from './mesh.js';

export const DISPLAYS = ['ANAGLYPH', 'INTERLACE', 'TIMESEQUENTIAL', 'SIDEBYSIDE', 'TOPBOTTOM'];
export const ANAGLYPHS = ['RED_CYAN', 'GREEN_MAGENTA', 'YELLOW_BLUE'];
export const INTERLACES = ['ROW_INTERLEAVED', 'COLUMN_INTERLEAVED', 'CHECKERBOARD_INTERLEAVED'];

// What a pair and a stereo camera are without being told.
export const defaultStereo = () => ({ display: 'ANAGLYPH', anaglyph: 'RED_CYAN', interlace: 'ROW_INTERLEAVED', swap: false, crosseyed: false, squeezed: false });
export const defaultCameraStereo = () => ({ mode: 'OFFAXIS', pivot: 'LEFT', distance: 0.065, plane: 1.95, spherical: false, poleMerge: false, poleFrom: 60, poleTo: 75 });

/** The views a render draws, or [null] for the one plain picture. */
export function renderedViews(doc) {
  const m = doc.render?.multiview;
  if (!m?.enabled) return [null];
  const list = m.format === 'STEREO_3D' ? m.views.slice(0, 2).map((v, i) => ({ ...v, side: i ? 1 : -1 })) : m.views.map((v) => ({ ...v, side: 0 }));
  const used = list.filter((v) => v.use !== false);
  return used.length ? used : [null];
}
/** The camera of a view: that with its suffix in place of another view's, as Camera_L and Camera_R. */
export function viewCamera(doc, view) {
  const cam = doc.objects.find((o) => o.id === doc.activeCamera);
  if (!cam || !view || view.side) return cam?.id ?? null;
  const own = doc.render.multiview.views.map((v) => v.suffix).filter((s) => s && cam.name.endsWith(s)).sort((a, b) => b.length - a.length)[0] ?? '';
  const name = cam.name.slice(0, cam.name.length - own.length) + (view.suffix ?? '');
  return doc.objects.find((o) => o.type === 'CAMERA' && o.name === name)?.id ?? cam.id;
}
/** The document as one view sees it. */
export const viewDocument = (doc, view) => (view ? { ...doc, _eye: { name: view.name, suffix: view.suffix, side: view.side }, activeCamera: viewCamera(doc, view) } : doc);

/** How far an eye is from the camera, and which way it turns: { aside, turn, shift (slope at the plane) }. */
function eyeOffset(s, side) {
  const share = s.pivot === 'CENTER' ? 0.5 : (s.pivot === 'LEFT') === (side < 0) ? 0 : 1;
  const aside = side * s.distance * share;
  return { aside, turn: s.mode === 'TOE' ? Math.atan(aside / Math.max(1e-6, s.plane)) : 0, shift: s.mode === 'OFFAXIS' ? -aside : 0 };
}
/** A camera as the eye of the document's view has it: { data, matrix }. The same when there is no such view. */
export function eyeCamera(doc, data, matrix) {
  const side = doc._eye?.side;
  if (!side || !data) return { data, matrix };
  const s = { ...defaultCameraStereo(), ...data.stereo };
  const pano = data.kind === 'PANO';
  // Every way of a panorama has eyes of its own; its rays see to that (aroundEye).
  if (pano && s.spherical) {
    const eye = { aside: side * s.distance * 0.5, plane: s.mode === 'PARALLEL' ? Infinity : s.plane, pole: s.poleMerge ? [(s.poleFrom * Math.PI) / 180, (s.poleTo * Math.PI) / 180] : null };
    return { data: { ...data, eye }, matrix };
  }
  const { aside, turn, shift } = eyeOffset(s, side);
  // The camera's own scale does not put the eyes further apart.
  const size = Math.hypot(matrix.elements[0], matrix.elements[1], matrix.elements[2]) || 1;
  const m = matrix.clone().multiply(new Matrix4().makeTranslation(aside / size, 0, 0)).multiply(new Matrix4().makeRotationY(turn));
  if (!shift || pano) return { data, matrix: m };
  // In widths of the film, by its lens; for a flat camera too.
  const film = data.fit === 'VERTICAL' ? data.sensorHeight ?? 24 : data.sensor ?? 36;
  return { data: { ...data, shiftX: (data.shiftX ?? 0) + (shift * (data.lens ?? 50)) / (film * Math.max(1e-6, s.plane)) }, matrix: m };
}
/** A panorama's ray from an eye that goes round with the way it looks: [from, way]. */
export function aroundEye(cam, way) {
  const { aside, plane, pole } = cam.eye;
  let off = aside;
  if (pole) {
    const high = Math.abs(Math.asin(Math.max(-1, Math.min(1, v3.dot(way, cam.up)))));
    if (high > pole[1]) off = 0; else if (high > pole[0]) off *= Math.cos(((high - pole[0]) / Math.max(1e-6, pole[1] - pole[0])) * Math.PI * 0.5);
  }
  const side = v3.cross(way, cam.up);
  const l = v3.len(side);
  if (!off || l < 1e-9) return [cam.position, way];
  const step = v3.mul(side, off / l);
  return [v3.add(cam.position, step), Number.isFinite(plane) ? v3.norm(v3.sub(v3.mul(way, plane), step)) : way];
}

// ─────────────── a pair as one picture

/** How large the one picture of a pair is. */
export const pairSize = (width, height, settings = {}) => [settings.display === 'SIDEBYSIDE' && !settings.squeezed ? width * 2 : width, settings.display === 'TOPBOTTOM' && !settings.squeezed ? height * 2 : height];

const CHANNELS = { RED_CYAN: [0, 1, 1], GREEN_MAGENTA: [1, 0, 1], YELLOW_BLUE: [0, 0, 1] };
/**
 * The two pictures of a pair as one. `left`, `right`: { width, height, rgba } with bytes from the top row down. `beat`: for pictures shown in turn,
 * which one.
 */
export function stereoPicture(left, right, settings = {}, beat = 0) {
  const s = { ...defaultStereo(), ...settings };
  const { width, height } = left;
  const [w, h] = pairSize(width, height, s);
  if (s.display === 'TIMESEQUENTIAL') return beat % 2 ? right : left;
  const out = new Uint8ClampedArray(w * h * 4);
  const both = [left.rgba, right.rgba];
  if (s.display === 'ANAGLYPH') {
    const from = CHANNELS[s.anaglyph] ?? CHANNELS.RED_CYAN;
    for (let i = 0; i < out.length; i += 4) {
      for (let c = 0; c < 3; c++) out[i + c] = both[from[c]][i + c];
      out[i + 3] = Math.max(both[0][i + 3], both[1][i + 3]);
    }
    return { width: w, height: h, rgba: out };
  }
  const swap = Number(s.swap);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let eye;
      let [a, b, step, down] = [x, y, 0, 0];
      if (s.display === 'INTERLACE') eye = (s.interlace === 'ROW_INTERLEAVED' ? height - 1 - y : s.interlace === 'COLUMN_INTERLEAVED' ? x : x + height - 1 - y) % 2 ^ swap;
      else if (s.display === 'SIDEBYSIDE') {
        const half = s.squeezed ? Math.floor(w / 2) : width;
        eye = Number(x >= half) ^ Number(s.crosseyed);
        a = x % half;
        if (s.squeezed) { a *= 2; step = 4; }
      } else {
        const half = s.squeezed ? Math.floor(h / 2) : height;
        eye = Number(y >= half);
        b = y % half;
        if (s.squeezed) { b *= 2; down = width * 4; }
      }
      const at = (y * w + x) * 4;
      const p = (Math.min(b, height - 1) * width + Math.min(a, width - 1)) * 4;
      for (let c = 0; c < 4; c++) out[at + c] = step || down ? (both[eye][p + c] + (both[eye][p + c + step + down] ?? both[eye][p + c])) / 2 : both[eye][p + c];
    }
  }
  return { width: w, height: h, rgba: out };
}
