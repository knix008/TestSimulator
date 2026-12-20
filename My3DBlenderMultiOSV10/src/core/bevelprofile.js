// The shape of a bevel drawn by hand: points from (1, 0) to (0, 1) with a handle kind each, and the steps a bevel takes along it.
// profile: { points: [{ x, y, h1, h2, left?, right? }], straight: steps on straight pieces too, even: steps of one length }; h1, h2: 'AUTO' | 'VECTOR' | 'FREE' | 'ALIGN'.

export const PROFILE_HANDLES = ['AUTO', 'VECTOR', 'FREE', 'ALIGN'];
const auto = (x, y) => ({ x, y, h1: 'AUTO', h2: 'AUTO' });
const sharp = (x, y) => ({ x, y, h1: 'VECTOR', h2: 'VECTOR' });
/** Shapes to start from. */
export const PROFILE_PRESETS = {
  LINE: () => [auto(1, 0), auto(0, 1)],
  SUPPORTS: () => [sharp(1, 0), sharp(1, 0.5), ...[1, 2, 3].map((k) => auto(1 - 0.5 * (1 - Math.cos((k * Math.PI) / 8)), 0.5 + 0.5 * Math.sin((k * Math.PI) / 8))), sharp(0.5, 1), sharp(0, 1)],
  CORNICE: () => [sharp(1, 0), sharp(1, 0.125), sharp(0.92, 0.16), auto(0.875, 0.25), auto(0.8, 0.25), sharp(0.733, 0.433), auto(0.582, 0.522), auto(0.4, 0.6), auto(0.289, 0.727), sharp(0.25, 0.925), sharp(0.175, 0.925), sharp(0.175, 1), sharp(0, 1)],
  CROWN: () => [sharp(1, 0), sharp(1, 0.25), sharp(0.75, 0.25), sharp(0.75, 0.325), auto(0.925, 0.4), auto(0.975, 0.5), auto(0.94, 0.65), sharp(0.85, 0.75), sharp(0.75, 0.875), sharp(0.5, 0.875), sharp(0.5, 1), sharp(0, 1)],
  STEPS: (count = 4) => { const out = [sharp(1, 0)]; for (let k = 1; k <= count; k++) out.push(sharp(1 - (k - 1) / count, k / count), sharp(1 - k / count, k / count)); return out; },
};
export const defaultProfile = () => ({ preset: 'LINE', points: PROFILE_PRESETS.LINE(), straight: false, even: false });

const r = Math.fround;
/** Both handles of every point. */
function handles(points) {
  return points.map((p, i) => {
    const next = points[i + 1];
    const before = points[i - 1] ?? { x: 2 * p.x - next.x, y: 2 * p.y - next.y };
    const after = next ?? { x: 2 * p.x - before.x, y: 2 * p.y - before.y };
    const [ax, ay, bx, by] = [r(p.x - before.x), r(p.y - before.y), r(after.x - p.x), r(after.y - p.y)];
    const [la, lb] = [r(Math.hypot(ax, ay)) || 1, r(Math.hypot(bx, by)) || 1];
    const [tx, ty] = [r(r(bx / lb) + r(ax / la)), r(r(by / lb) + r(ay / la))];
    // As long as makes a quarter of a circle round when four points lie on one.
    const size = r(r(Math.hypot(tx, ty)) * r(2.5614));
    const one = (kind, held, sign, len, d) => {
      if (kind === 'VECTOR') return [p.x + (sign * d[0]) / 3, p.y + (sign * d[1]) / 3];
      if ((kind === 'FREE' || kind === 'ALIGN') && held) return held;
      const share = r(len / size);
      return size ? [r(p.x + sign * r(tx * share)), r(p.y + sign * r(ty * share))] : [p.x, p.y];
    };
    return [one(p.h1 ?? 'AUTO', p.left, -1, la, [ax, ay]), one(p.h2 ?? 'AUTO', p.right, 1, lb, [bx, by])];
  });
}

/** Steps along each piece, the more bent ones first when there are not enough to go round, of equal bends the later. */
function shares(points, sides, count, straight) {
  const pieces = points.length - 1;
  const bent = Array.from({ length: pieces }, (_, i) => (points[i].h2 ?? 'AUTO') !== 'VECTOR' || (points[i + 1].h1 ?? 'AUTO') !== 'VECTOR');
  const turn = Array.from({ length: pieces }, (_, i) => {
    const way = (x, y) => { const [p, q] = [r(r(x[0]) - r(y[0])), r(r(x[1]) - r(y[1]))]; const l = r(Math.sqrt(r(r(p * p) + r(q * q)))); const s = l > 0 ? r(1 / l) : 0; return [r(p * s), r(q * s)]; };
    const a = way([points[i].x, points[i].y], sides[i][1]);
    const b = way(sides[i + 1][0], [points[i + 1].x, points[i + 1].y]);
    return r(Math.acos(Math.max(-1, Math.min(1, r(r(a[0] * b[0]) + r(a[1] * b[1]))))));
  });
  const order = Array.from({ length: pieces }, (_, i) => i).sort((i, j) => Number(bent[j]) - Number(bent[i]) || (Math.abs(turn[j] - turn[i]) > 1e-5 || turn[i] < 1e-2 ? turn[j] - turn[i] || i - j : j - i));
  const out = new Array(pieces).fill(0);
  if (count < pieces) { for (let k = 0; k < count; k++) out[order[k]] = 1; return out; }
  const curved = bent.filter(Boolean).length;
  const all = straight || !curved;
  if (!all) for (let i = 0; i < pieces; i++) if (!bent[i]) out[i] = 1;
  const among = all ? order : order.filter((i) => bent[i]);
  const left = all ? count : count - (pieces - curved);
  const each = Math.floor(left / among.length);
  among.forEach((i, k) => { out[i] = each + (k < left - each * among.length ? 1 : 0); });
  return out;
}

const along = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
function stepped(points, count, straight) {
  const sides = handles(points);
  const list = [];
  shares(points, sides, count, straight).forEach((n, i) => {
    const [p, q] = [points[i], points[i + 1]];
    const [h, g] = [sides[i][1], sides[i + 1][0]];
    for (let k = 0; k < n; k++) { const t = k / n; list.push([along(p.x, h[0], g[0], q.x, t), along(p.y, h[1], g[1], q.y, t)]); }
  });
  const end = points[points.length - 1];
  list.push([end.x, end.y]);
  return list;
}

/** The profile in so many steps: count + 1 points from its start to its end. */
export function profilePoints(profile, count) {
  const points = profile?.points?.length > 1 ? profile.points : PROFILE_PRESETS.LINE();
  if (!profile?.even) return stepped(points, count, profile?.straight);
  const fine = stepped(points, Math.max(16, Math.min(512, (points.length - 1) * 16)), true);
  const reach = [0];
  for (let i = 1; i < fine.length; i++) reach.push(reach[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const out = [];
  for (let k = 0, i = 0; k < count; k++) {
    const goal = (reach[reach.length - 1] * k) / count;
    while (i < fine.length - 2 && reach[i + 1] <= goal) i++;
    const t = (goal - reach[i]) / (reach[i + 1] - reach[i] || 1);
    out.push([fine[i][0] + (fine[i + 1][0] - fine[i][0]) * t, fine[i][1] + (fine[i + 1][1] - fine[i][1]) * t]);
  }
  out.push([...fine[fine.length - 1]]);
  return out;
}
