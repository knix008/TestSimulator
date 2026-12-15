// Faces in pictures, without the page: reading what the detector says, straightening a face for the
// recogniser, and putting the faces of one person together. Pure.

export const DETECT_SIZE = 640;
export const FACE_SIZE = 112;
/** Where the eyes, the nose and the corners of the mouth are in a straightened face of 112 × 112. */
const PLACES = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

/** The detector's outputs (cls_8 … kps_32) as faces [{ x, y, w, h, score, points }] in its square. */
export function readFaces(out, { threshold = 0.75, size = DETECT_SIZE } = {}) {
  const found = [];
  for (const stride of [8, 16, 32]) {
    const columns = size / stride;
    const [cls, obj, box, kps] = ['cls', 'obj', 'bbox', 'kps'].map((name) => out[`${name}_${stride}`].data);
    for (let i = 0; i < cls.length; i += 1) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (score < threshold) continue;
      const [column, row] = [i % columns, Math.floor(i / columns)];
      const [w, h] = [Math.exp(box[i * 4 + 2]) * stride, Math.exp(box[i * 4 + 3]) * stride];
      const points = Array.from({ length: 5 }, (_, k) => [(kps[i * 10 + k * 2] + column) * stride, (kps[i * 10 + k * 2 + 1] + row) * stride]);
      found.push({ x: (column + box[i * 4]) * stride - w / 2, y: (row + box[i * 4 + 1]) * stride - h / 2, w, h, score, points });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const face of found) if (!kept.some((k) => overlap(k, face) > 0.3)) kept.push(face);
  return kept;
}

/** The turn, size and shift [a, b, e, f] (x' = ax - by + e, y' = bx + ay + f) that bring `points` nearest to their places. */
export function straighten(points) {
  const mean = (list, k) => list.reduce((sum, p) => sum + p[k], 0) / list.length;
  const [mx, my, tx, ty] = [mean(points, 0), mean(points, 1), mean(PLACES, 0), mean(PLACES, 1)];
  let [cos, sin, all] = [0, 0, 0];
  points.forEach(([x, y], i) => {
    const [px, py, qx, qy] = [x - mx, y - my, PLACES[i][0] - tx, PLACES[i][1] - ty];
    cos += px * qx + py * qy;
    sin += px * qy - py * qx;
    all += px * px + py * py;
  });
  const [a, b] = [cos / (all || 1), sin / (all || 1)];
  return [a, b, tx - a * mx + b * my, ty - b * mx - a * my];
}

export function unit(vector) {
  const size = Math.hypot(...vector) || 1;
  return Float32Array.from(vector, (v) => v / size);
}
export const likeness = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i]; return sum; };

/** Two faces this alike are of one person (the recogniser's own limit for pairs is 0.363). */
export const SAME = 0.42;

/** The middle of a person's faces. */
export function middle(vectors) {
  const sum = new Float32Array(vectors[0].length);
  for (const v of vectors) for (let i = 0; i < v.length; i += 1) sum[i] += v[i];
  return unit(sum);
}

/**
 * Gives every face without a person one: the most alike person, or a new one. Faces already given stay
 * (the user may have corrected them). `faces`: [{ vec, person, not: [ids] }]; answers the ids of new people.
 */
export function group(faces, newId) {
  const people = new Map();
  for (const f of faces) if (f.person) people.set(f.person, [...(people.get(f.person) ?? []), f.vec]);
  const centre = new Map([...people].map(([id, list]) => [id, middle(list)]));
  const made = new Set();
  const join = (id, vec) => { const list = people.get(id) ?? []; list.push(vec); people.set(id, list); centre.set(id, middle(list)); };
  // Clear faces first: they make the better middles.
  for (const face of faces.filter((f) => !f.person).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    let best = null;
    let most = SAME;
    for (const [id, vec] of centre) { const like = face.not?.includes(id) ? 0 : likeness(vec, face.vec); if (like > most) { most = like; best = id; } }
    if (!best) { best = newId(); made.add(best); }
    face.person = best;
    join(best, face.vec);
  }
  // Two new groups may turn out to be one person; a group the user knows is never given away.
  for (let again = true; again;) {
    again = false;
    const ids = [...centre.keys()];
    for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) {
      if (!made.has(b) || !centre.has(a) || !centre.has(b) || likeness(centre.get(a), centre.get(b)) < SAME + 0.06) continue;
      const moving = faces.filter((f) => f.person === b);
      if (moving.some((f) => f.not?.includes(a))) continue;
      for (const f of moving) f.person = a;
      people.set(a, [...people.get(a), ...people.get(b)]);
      centre.set(a, middle(people.get(a)));
      people.delete(b);
      centre.delete(b);
      made.delete(b);
      again = true;
    }
  }
  return [...made];
}
