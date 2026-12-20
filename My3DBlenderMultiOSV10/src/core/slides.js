// Sliding edge loops and vertices along the edges that leave them, with the UV maps kept where they lay on the surface.
import { edgeKey, edgeMap, faceNormal, selectedEdges } from './mesh.js';
import { hiddenVerts } from './meshhide.js';

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/** The other edge of a face at one of its corners: the vertex at its far end. */
function across(face, v, w) {
  const i = face.indexOf(v);
  const [p, n] = [face[(i + face.length - 1) % face.length], face[(i + 1) % face.length]];
  return p === w ? n : p;
}

/**
 * Goes round a vertex from a selected edge over the faces on one side, to the next selected edge, the rim of the mesh or, at the end of a
 * loop, only over the first face. Returns the way to slide there and the face the turn ends in.
 */
function turn(mesh, edges, chosen, v, from, face, last) {
  const p = mesh.verts[v];
  let [w, f, n, total] = [from, face, 0, 0];
  let way = [0, 0, 0];
  const done = (end) => { const l = len(way); return { way: n ? (l > 1e-12 ? way.map((c) => (c / l) * (total / n)) : [0, 0, 0]) : null, face: end }; };
  for (let guard = 0; guard < 1000; guard++) {
    const next = across(mesh.faces[f], v, w);
    if (chosen.has(edgeKey(v, next))) {
      if (n) return done(f);
      // No edge in between: across the corner, to its opposite or into the face.
      const ring = mesh.faces[f];
      if (ring.length === 4) return { way: sub(mesh.verts[ring[(ring.indexOf(v) + 2) % 4]], p), face: f };
      const [a, b] = [sub(mesh.verts[w], p), sub(mesh.verts[next], p)];
      const [la, lb] = [len(a) || 1, len(b) || 1];
      let mid = add(a.map((c) => c / la), b.map((c) => c / lb));
      if (len(mid) < 1e-6) { const i = ring.indexOf(v); mid = cross(faceNormal(mesh, ring), sub(mesh.verts[ring[(i + 1) % ring.length]], p)); }
      const lm = len(mid) || 1;
      return { way: mid.map((c) => (c / lm) * ((la + lb) / 2)), face: f };
    }
    const d = sub(mesh.verts[next], p);
    const l = len(d);
    total += l; n++;
    way = add(way, d, 1 / (l || 1));
    const beyond = edges.get(edgeKey(v, next)).faces.find((x) => x !== f);
    if (last || beyond === undefined) return { ...done(f), open: !last };
    [w, f] = [next, beyond];
  }
  return done(f);
}

/**
 * The loops of selected edges, each vertex with its two ways to slide: { list: [{ v, sides: [plus, minus], loop }], loops }, or a string that
 * says why it cannot be done. Plus goes to the later of the two faces at a loop's first edge.
 */
export function edgeSlides(mesh) {
  const edges = edgeMap(mesh);
  const hidden = new Set(hiddenVerts(mesh));
  const picked = selectedEdges(mesh).filter((e) => !hidden.has(e.a) && !hidden.has(e.b));
  if (!picked.length) return 'none';
  const chosen = new Set(picked.map((e) => edgeKey(e.a, e.b)));
  const at = new Map();
  for (const e of picked) {
    const faces = edges.get(edgeKey(e.a, e.b)).faces;
    if (!faces.length || faces.length > 2) return 'wire';
    for (const [v, w] of [[e.a, e.b], [e.b, e.a]]) { if (!at.has(v)) at.set(v, []); at.get(v).push(w); }
  }
  for (const list of at.values()) if (list.length > 2) return 'fork';
  const list = [];
  const seen = new Set();
  const order = [...at.keys()].sort((a, b) => a - b);
  let loops = 0;
  const walk = (start) => {
    let [v, w] = [start, at.get(start)[0]];
    const faces = [...edges.get(edgeKey(v, w)).faces].sort((a, b) => b - a);
    let sides = [faces[0], faces[1]];
    const loop = loops++;
    const first = { v, faces: [...sides], next: w };
    while (w !== undefined) {
      // Onto the far end of the edge v–w.
      const onward = at.get(w).find((x) => x !== v);
      const out = sides.map((f) => (f === undefined ? null : turn(mesh, edges, chosen, w, v, f, onward === undefined)));
      if (w !== first.v) { list.push({ v: w, sides: out.map((o) => o?.way ?? null), loop }); seen.add(w); }
      sides = out.map((o) => o?.face);
      if (w === first.v) { list.push({ v: w, sides: out.map((o) => o?.way ?? null), loop }); seen.add(w); break; }
      if (onward === undefined) { list.push({ v: first.v, sides: first.faces.map((f) => (f === undefined ? null : turn(mesh, edges, chosen, first.v, first.next, f, true).way)), loop }); seen.add(first.v); break; }
      // Where the rim ended a turn, the next edge's face on that side is the one not yet taken.
      const next = edges.get(edgeKey(w, onward)).faces;
      sides = sides.map((f, k) => (f !== undefined && next.includes(f) ? f : next.find((x) => x !== sides[1 - k])));
      [v, w] = [w, onward];
    }
  };
  for (const v of order) if (!seen.has(v) && at.get(v).length === 1) walk(v);
  for (const v of order) if (!seen.has(v)) walk(v);
  list.sort((a, b) => a.v - b.v);
  return { list, loops };
}

/** The ways a lone vertex can slide: one for each edge at it. */
export function vertSlides(mesh) {
  const hidden = new Set(hiddenVerts(mesh));
  const on = new Set((mesh.selV ?? []).filter((i) => mesh.verts[i] && !hidden.has(i)));
  if (!on.size) return 'none';
  const ways = new Map([...on].map((i) => [i, []]));
  for (const e of edgeMap(mesh).values()) for (const [v, w] of [[e.a, e.b], [e.b, e.a]]) if (on.has(v) && !hidden.has(w)) ways.get(v).push(w);
  const list = [...on].sort((a, b) => a - b).flatMap((v) => (ways.get(v).length ? [{ v, ends: ways.get(v).sort((a, b) => a - b) }] : []));
  return list.length ? { list } : 'wire';
}

/**
 * Slides already set up. `kind` 'EDGE' or 'VERT'; `picks` (vert → end vertex) says which edge a vertex goes along, `turned` (loop numbers) which
 * loops have their sides swapped. apply(value, { even, flipped, clamp, lead }) always starts from the same places.
 */
export function startSlide(mesh, kind) {
  const found = kind === 'EDGE' ? edgeSlides(mesh) : vertSlides(mesh);
  if (typeof found === 'string') return { error: found };
  const start = mesh.verts;
  const uvs = mesh.uvs;
  const x = { kind, list: found.list, loops: found.loops ?? 0, picks: new Map(), turned: new Set(), lead: found.list[0].v };
  const waysOf = (s) => (kind === 'EDGE' ? (x.turned.has(s.loop) ? [s.sides[1], s.sides[0]] : s.sides) : [sub(start[x.picks.get(s.v) ?? s.ends[0]], start[s.v]), null]);
  x.waysOf = waysOf;
  x.apply = (value, { even = false, flipped = false, clamp = true, uv = true, lead = x.lead } = {}) => {
    const k = clamp ? Math.max(kind === 'EDGE' ? -1 : 0, Math.min(1, value)) : value;
    const head = waysOf(x.list.find((s) => s.v === lead) ?? x.list[0]);
    const size = (w) => (w ? len(w) : 0);
    const moved = new Map();
    for (const s of x.list) {
      const [plus, minus] = waysOf(s);
      const p = start[s.v];
      let to = null;
      if (kind === 'VERT') {
        const l = size(plus);
        const lead0 = size(head[0]);
        const f = !even ? k : l > 1e-12 ? (flipped ? (l - (1 - k) * lead0) / l : (k * lead0) / l) : 0;
        to = add(p, plus, clamp ? Math.max(0, Math.min(1, f)) : f);
      } else if (!even) {
        const side = k < 0 ? minus : plus;
        // Beyond the ends it goes straight on along the side it is on.
        if (side) to = add(p, side, Math.abs(k));
      } else {
        // Over the straight line between the two ends every vertex keeps the first one's distance to one of them; its own place divides that line.
        const [to0, to1] = [minus ?? [0, 0, 0], plus ?? [0, 0, 0]];
        const line = sub(to1, to0);
        const l = len(line);
        const lead0 = len(sub(head[0] ?? [0, 0, 0], head[1] ?? [0, 0, 0]));
        if (l > 1e-12) {
          const own = Math.max(0, Math.min(1, -dot(to0, line) / (l * l)));
          const w = flipped ? Math.min(l, (lead0 * (1 + k)) / 2) / l : 1 - Math.min(l, (lead0 * (1 - k)) / 2) / l;
          to = w < own ? add(p, to0, 1 - w / own) : add(p, to1, own < 1 ? (w - own) / (1 - own) : 0);
        }
      }
      if (to) moved.set(s.v, to);
    }
    mesh.verts = start.map((p, i) => moved.get(i) ?? p);
    if (uvs) mesh.uvs = uv ? carried(mesh, start, uvs, moved) : uvs;
    return moved;
  };
  x.cancel = () => { mesh.verts = start; mesh.uvs = uvs; };
  return x;
}

/** The UV map after some vertices went along the surface: each corner reads the map where it now is. */
export function carried(mesh, start, uvs, moved) {
  const steps = new Map();
  mesh.faces.forEach((face, f) => {
    face.forEach((v, i) => {
      const to = moved.get(v);
      const map = uvs[f];
      if (!to || !map) return;
      const n = face.length;
      const [a, b] = [(i + n - 1) % n, (i + 1) % n];
      const [p, e1, e2] = [start[v], sub(start[face[a]], start[v]), sub(start[face[b]], start[v])];
      const d = sub(to, p);
      const [g11, g12, g22, h1, h2] = [dot(e1, e1), dot(e1, e2), dot(e2, e2), dot(d, e1), dot(d, e2)];
      const det = g11 * g22 - g12 * g12;
      if (!(det > 1e-16)) return;
      const [s, t] = [(h1 * g22 - h2 * g12) / det, (h2 * g11 - h1 * g12) / det];
      const step = [0, 1].map((k) => s * (map[a][k] - map[i][k]) + t * (map[b][k] - map[i][k]));
      if (!steps.has(v)) steps.set(v, []);
      // The face it moves into knows best where it lies; the others follow it when their maps meet here.
      steps.get(v).push({ f, i, uv: map[i], step, inside: Math.min(s, t) });
    });
  });
  const out = [...uvs];
  for (const list of steps.values()) {
    const best = list.reduce((a, b) => (b.inside > a.inside ? b : a));
    for (const c of list) {
      const joined = Math.hypot(c.uv[0] - best.uv[0], c.uv[1] - best.uv[1]) < 1e-6;
      const step = joined ? best.step : c.step;
      if (out[c.f] === uvs[c.f]) out[c.f] = uvs[c.f].map((q) => q);
      out[c.f][c.i] = [c.uv[0] + step[0], c.uv[1] + step[1]];
    }
  }
  return out;
}
