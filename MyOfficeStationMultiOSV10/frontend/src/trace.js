// A building out of its drawing: the walls, doors and windows a picture of a floor plan shows. It looks
// for dark strokes that run across or down; what is at an angle has to be drawn by hand.

/** Dark or not, for every point. A drawing that is white on blue is turned around. */
function ink({ data, width: W, height: H }) {
  const g = new Uint8Array(W * H); const count = new Array(256).fill(0); let sum = 0;
  for (let i = 0; i < g.length; i++) { const a = data[i * 4 + 3] / 255; const v = Math.round((data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) * a + 255 * (1 - a)); g[i] = v; count[v] += 1; sum += v; }
  const turned = sum / g.length < 110; if (turned) { count.reverse(); sum = 255 * g.length - sum; }
  // The value that best divides dark from light (Otsu).
  let below = 0; let n = 0; let best = -1; let limit = 128;
  for (let v = 0; v < 256; v++) { n += count[v]; if (!n || n === g.length) continue; below += v * count[v]; const d = below / n - (sum - below) / (g.length - n); const s = n * (g.length - n) * d * d; if (s > best) { best = s; limit = v; } }
  limit = Math.min(185, Math.max(70, limit)); const out = new Uint8Array(W * H); for (let i = 0; i < g.length; i++) out[i] = (turned ? 255 - g[i] : g[i]) <= limit ? 1 : 0; return out;
}
/** Strokes along u (of `N` points) at rows v (of `M`): { a, b, mid, thick }. */
function strokes(at, N, M, least) {
  const done = []; let open = [];
  for (let v = 0; v < M; v++) {
    const runs = []; let from = -1; let last = -9;
    for (let u = 0; u <= N; u++) { if (u < N && at(u, v)) { if (from < 0) from = u; last = u; } else if (from >= 0 && (u - last > 2 || u === N)) { if (last - from + 1 >= least) runs.push([from, last]); from = -1; } }
    const next = [];
    for (const [a, b] of runs) { const o = open.find((r) => !r.taken && Math.min(b, r.b) - Math.max(a, r.a) > 0.6 * Math.min(b - a, r.b - r.a) && Math.abs((b - a) - (r.b - r.a)) < 0.7 * Math.max(b - a, r.b - r.a)); if (o) { o.taken = true; o.rows.push([a, b]); o.end = v; o.a = a; o.b = b; next.push(o); } else next.push({ a, b, rows: [[a, b]], start: v, end: v, taken: true }); }
    for (const o of open) if (!o.taken) done.push(o); for (const o of next) o.taken = false; open = next;
  }
  done.push(...open); const mid = (l) => l.sort((x, y) => x - y)[l.length >> 1];
  return done.map((o) => ({ a: mid(o.rows.map((r) => r[0])), b: mid(o.rows.map((r) => r[1])), mid: (o.start + o.end) / 2, thick: o.end - o.start + 1 }));
}
const len = (s) => s.b - s.a; const total = (l) => l.reduce((n, s) => n + len(s), 0);
/** Two thin lines beside each other are the two faces of one wall. */
function pairs(thin, least, most) {
  const out = []; const used = new Set(); const all = thin.map((s, i) => [s, i]).sort((x, y) => x[0].mid - y[0].mid);
  for (const [s, i] of all) { if (used.has(i)) continue; const p = all.find(([t, k]) => k !== i && !used.has(k) && t.mid - s.mid >= least && t.mid - s.mid <= most && Math.min(s.b, t.b) - Math.max(s.a, t.a) > 0.7 * Math.max(len(s), len(t))); if (!p) continue; used.add(i).add(p[1]); out.push({ a: Math.min(s.a, p[0].a), b: Math.max(s.b, p[0].b), mid: (s.mid + p[0].mid) / 2, thick: p[0].mid - s.mid }); }
  return { out, left: thin.filter((_, i) => !used.has(i)) };
}

/** `picture`: an ImageData; `metres`: how wide it is in reality. Answers { walls: [[x1, y1, x2, y2]],
 *  items: [{ kind, model, x, y, turn, size }] }, places in thousandths of the picture. */
export function trace(picture, metres) {
  const { width: W, height: H } = picture; const m = W / metres; const dark = ink(picture); const least = Math.max(10, 0.4 * m);
  const ways = [strokes((u, v) => dark[v * W + u], W, H, least), strokes((u, v) => dark[u * W + v], H, W, least)];
  const sure = Math.max(3, 0.07 * m); const solid = ways.map((l) => l.filter((s) => s.thick >= sure && s.thick <= 0.75 * m && len(s) > 1.5 * s.thick)); const thin = ways.map((l) => l.filter((s) => s.thick < sure));
  // Filled walls are the plainest sign; then double lines; with single lines only, the long ones.
  let walls = solid; const big = W + H;
  if (total(solid.flat()) < 0.3 * big) { const two = thin.map((l) => pairs(l, Math.max(2, 0.06 * m), 0.42 * m)); walls = solid.map((l, i) => [...l, ...two[i].out]); if (total(walls.flat()) < 0.3 * big) walls = walls.map((l, i) => [...l, ...two[i].left.filter((s) => len(s) > 0.9 * m)]); }
  const thicks = walls.flat().sort((a, b) => a.thick - b.thick); let half = total(thicks) / 2; let usual = sure; for (const s of thicks) { usual = s.thick; half -= len(s); if (half <= 0) break; }
  walls = walls.map((l) => l.filter((s) => s.thick >= 0.4 * usual)); const near = Math.max(0.14 * m, usual * 0.8); const items = [];
  const meets = (other, u, v, more = near) => other.some((w) => Math.abs(w.mid - u) <= more && v >= w.a - more && v <= w.b + more);
  const joined = walls.map((list, way) => {
    const other = walls[1 - way]; const lines = [];
    for (const s of [...list].sort((x, y) => x.mid - y.mid)) { const l = lines.find((x) => Math.abs(x.mid - s.mid) <= near * 0.7); if (l) { l.parts.push(s); l.mid = l.parts.reduce((n, p) => n + p.mid * len(p), 0) / total(l.parts); } else lines.push({ mid: s.mid, parts: [s] }); }
    return lines.flatMap(({ mid, parts }) => {
      const out = [];
      for (const p of parts.sort((x, y) => x.a - y.a)) {
        const o = out.at(-1); const gap = o ? p.a - o.b : Infinity;
        if (o && gap <= 0.2 * m) { o.b = Math.max(o.b, p.b); continue; }
        if (o && gap <= 4 * m) {
          // Lines that go on through the gap are glass.
          let glass = 0; let was = false; const r = Math.round(usual * 0.75 + 1);
          for (let v = Math.round(mid) - r; v <= mid + r; v++) { let n = 0; for (let u = Math.ceil(o.b + 1); u < p.a; u++) if (way ? dark[u * W + v] : dark[v * W + u]) n += 1; const on = n > 0.8 * (gap - 2); if (on && !was) glass += 1; was = on; }
          const both = meets(other, o.b, mid) && meets(other, p.a, mid); const model = glass ? 'window' : gap >= 0.55 * m && gap <= 1.45 * m && !(both && gap > 0.95 * m) ? 'entry' : '';
          if (model) { const u = (o.b + p.a) / 2; const [x, y] = way ? [mid, u] : [u, mid]; items.push({ kind: 'item', model, x: Math.round((x / W) * 1000), y: Math.round((y / H) * 1000), turn: way ? 90 : 0, size: Math.min(400, Math.max(30, Math.round((gap / m / (model === 'window' ? 1.2 : 1)) * 100))) }); o.b = Math.max(o.b, p.b); continue; }
        }
        out.push({ a: p.a, b: p.b, mid });
      }
      return out;
    });
  });
  // Ends go to the middle of the wall they meet; short strokes that meet nothing are no walls.
  const reach = Math.max(0.3 * m, usual);
  const ended = joined.map((l, way) => l.map((s) => { const o = joined[1 - way]; const to = (u) => o.filter((w) => Math.abs(w.mid - u) <= reach && s.mid >= w.a - reach && s.mid <= w.b + reach).sort((x, y) => Math.abs(x.mid - u) - Math.abs(y.mid - u))[0]?.mid; const a = to(s.a); const b = to(s.b); return { a: a ?? s.a, b: b ?? s.b, mid: s.mid, free: a === undefined && b === undefined }; }).filter((s) => len(s) > 0.35 * m && !(s.free && len(s) < 1.2 * m)));
  const k = (v, n) => Math.min(1000, Math.max(0, Math.round((v / n) * 1000)));
  const out = [...ended[0].map((s) => [k(s.a, W), k(s.mid, H), k(s.b, W), k(s.mid, H)]), ...ended[1].map((s) => [k(s.mid, W), k(s.a, H), k(s.mid, W), k(s.b, H)])].slice(0, 1000);
  return { walls: out, items: items.slice(0, 300) };
}
