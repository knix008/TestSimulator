// The open shutter while a picture is taken: the moment a path belongs to, and where everything is then. A moment is a share of the time the
// shutter is open (0…1). motion.js works out the tables; here they are read, path by path.
//
// scene.shutter: { samples (moments known, evenly spread over 0…1), row (for each triangle its row in the tables, −1 when it stands still), positions and
// normals (row · samples · 9 numbers), cameras (descriptions evenly spread, or null), places (for each place its row or −1), matrices (row · samples · 24: to
// the world, then back, 12 each), volumes ([{ index, inverse (samples · 12), blur }]), table (256 moments by the share of the light that has come in, or null),
// rolling (the share of the time one row of the picture takes, or null) }.

/** The moment of the path being followed. */
export let now = null;
export const setMoment = (t) => { now = t; };

const mixed = (a, b, f) => (typeof a === 'number' ? a + (b - a) * f : a.map((x, k) => x + (b[k] - x) * f));
/** A camera between two of its descriptions. */
export function cameraAt(cameras, t) {
  const x = Math.max(0, Math.min(1, t)) * (cameras.length - 1);
  const i = Math.min(cameras.length - 2, Math.floor(x));
  const [a, b, f] = [cameras[i], cameras[i + 1], x - i];
  return { ...a, position: mixed(a.position, b.position, f), right: mixed(a.right, b.right, f), up: mixed(a.up, b.up, f), forward: mixed(a.forward, b.forward, f), tanHalf: mixed(a.tanHalf, b.tanHalf, f), shift: mixed(a.shift, b.shift, f) };
}

/** The moment for a random number, at a height of the picture (0 at its top): by how far the shutter is open, and by its rolling. */
export function momentOf({ table, rolling }, u, height) {
  let t = u;
  if (table) { const x = u * (table.length - 1); const i = Math.min(table.length - 2, Math.floor(x)); t = table[i] + (table[i + 1] - table[i]) * (x - i); }
  // Rolling: the picture is read from the top down, each row for a share of the whole time.
  return rolling == null ? t : 0.5 + (t - 0.5) * rolling + (height - 0.5) * (1 - rolling);
}

/** Numbers between two moments of a table, `width` a moment. */
function pickAt(table, from, width, samples, t, out) {
  const x = Math.max(0, Math.min(1, t)) * (samples - 1);
  const i = Math.min(samples - 2, Math.floor(x));
  const f = x - i;
  const at = from + i * width;
  for (let k = 0; k < width; k++) { const a = table[at + k]; out[k] = a + (table[at + width + k] - a) * f; }
  return out;
}

/** Opens the shutter for one path: sets the moment, the camera, and the volumes that move as wholes. */
export function openShutter(scene, u, height) {
  const s = scene.shutter;
  now = momentOf(s, u, height);
  if (s.cameras) scene.camera = cameraAt(s.cameras, now);
  for (const v of s.volumes) {
    const medium = scene.volumes[v.index];
    medium.box ??= { min: medium.min, max: medium.max };
    medium.inverse = pickAt(v.inverse, 0, 12, s.samples, now, (v.held ??= new Float64Array(12)));
    if (medium.blur && v.blur) { medium.blur.box ??= { min: medium.blur.min, max: medium.blur.max }; medium.blur.inverse = pickAt(v.blur, 0, 12, s.samples, now, (v.heldBlur ??= new Float64Array(12))); }
  }
}

/** Puts a triangle that was hit, and the place of its object, where they are at this moment: what reads them afterwards finds them there. */
export function settle(scene, tri) {
  const s = scene.shutter;
  const row = s.row[tri];
  if (row < 0) return;
  const x = Math.max(0, Math.min(1, now)) * (s.samples - 1);
  const i = Math.min(s.samples - 2, Math.floor(x));
  const f = x - i;
  const [a, b, o] = [(row * s.samples + i) * 9, (row * s.samples + i + 1) * 9, tri * 9];
  for (let k = 0; k < 9; k++) {
    scene.positions[o + k] = s.positions[a + k] + (s.positions[b + k] - s.positions[a + k]) * f;
    scene.normals[o + k] = s.normals[a + k] + (s.normals[b + k] - s.normals[a + k]) * f;
  }
  const place = scene.triPlace?.[tri] ?? -1;
  const at = place >= 0 ? s.places[place] : -1;
  if (at < 0) return;
  const m = pickAt(s.matrices, at * s.samples * 24, 24, s.samples, now, new Array(24));
  const record = scene.places[place];
  record.matrix = m.slice(0, 12);
  record.inverse = m.slice(12);
  record.location = [m[3], m[7], m[11]];
}
