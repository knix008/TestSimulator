// A surface as the lobes it throws light in: sheen over a coat over metal, glass, a highlight and what lies under it. Each lobe knows
// what it sends from the view to a light, and can draw a way on. `surf` is a material or the answer of a node tree.
import { v3 } from './mesh.js';
import { bend, bentThrough, conductorF, dielectricF, drawMirror, f0Of, facets, fibres, iorOf, liftNormal, manyBounces, meanF, mirrorChance, mirrored, reflectShare, rimDip, rimF, rimMeanF, velvet } from './microfacet.js';
import { ALL_RAYS, RAY, shareOf } from './rays.js';
import { around, filmFresnel, hairChance, hairSample, hairValue, roughDiffuse, toonChance, toonSample, toonValue } from './shadelobes.js';
import { stretch, tangentOf } from './surface.js';

const ONE = [1, 1, 1];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const times = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const by = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const mean = (a) => (a[0] + a[1] + a[2]) / 3;
const most = (a) => Math.max(a[0], a[1], a[2]);

/** How rough a surface is along and across its tangent, and that tangent. */
function grainOf(surf, n) {
  const r = clamp01(surf.roughness ?? 0.5);
  const a = r * r;
  const s = surf.stretchBy ?? 0;
  if (!s && !(surf.anisotropic > 0)) return { ax: a, ay: a };
  const [ax, ay] = s ? [a * s, a / s] : stretch(r, surf.anisotropic);
  let t = surf.tangent ?? tangentOf(n);
  t = v3.sub(t, v3.mul(n, v3.dot(n, t)));
  t = v3.len(t) > 1e-6 ? v3.norm(t) : tangentOf(n);
  const turn = (surf.anisotropicRotation ?? 0) * 2 * Math.PI;
  return { ax: Math.min(1, ax), ay: Math.min(1, ay), tangent: turn ? v3.add(v3.mul(t, Math.cos(turn)), v3.mul(v3.cross(n, t), Math.sin(turn))) : t };
}

/** What a thin film over a body reflects by the cosine, brought to the mirror colour `f0` the surface is said to have. */
function filmed(surf, index, eta, f0) {
  const real = f0Of(eta);
  return (c) => {
    const F = filmFresnel(surf.thinFilm, index, eta, c);
    if (!f0 || real <= 1e-5 || F.every((x) => x >= 1)) return F;
    return F.map((x, k) => clamp01(x * (1 + (f0[k] / real - 1) * clamp01((x - 1) / (real - 1)))));
  };
}
const even = (n, random) => { const r = random(); return around(n, Math.sqrt(Math.max(0, 1 - r)), 2 * Math.PI * random()); };

/**
 * The lobes of a surface seen along `view`. `n`: the shading normal, `flat`: the one before bumps (both on the side the view is on),
 * `entering`: whether the ray comes from outside, `scattered`: whether the path was spread by something diffuse already, `deep`: whether light can
 * walk under the surface. Answers { lobes, pick, cover }: cover is what the sheen and the coat let through, for a glow below them.
 */
export function makeLobes(surf, n, view, { flat = n, entering = true, scattered = false, deep = () => true, glossy = true } = {}) {
  const lobes = [];
  let W = ONE;
  // On a bumped surface soft light fades where the smooth one turns away, instead of ending in a hard line.
  const bumped = flat !== n && !surf.hair;
  const fade = (l) => { const g = v3.dot(flat, l) / Math.max(1e-6, v3.dot(n, l) * v3.dot(flat, n)); return g >= 1 ? 1 : g <= 0 ? 0 : g * (1 + g - g * g); };
  const add = (lobe) => {
    if (!(lobe.pick > 1e-7)) return;
    if (bumped && lobe.cls === 'D') {
      const { at, draw } = lobe;
      lobes.push({ ...lobe, at: (l) => { const v = at(l); return v && by(v, fade(l)); }, draw: (random) => { const s = draw(random); return s?.d ? { ...s, weight: by(s.weight, fade(s.d)) } : s; } });
    } else lobes.push(lobe);
  };
  const done = () => { let pick = 0; for (const l of lobes) pick += l.pick; return { lobes, pick, cover, n }; };
  let cover = ONE;
  if (surf.hair) {
    add({ cls: 'H', pick: 1, rough: 1, color: surf.baseColor, at: (l) => hairValue(surf.hair, n, view, l), chance: (l) => hairChance(surf.hair, n, view, l), draw: (random) => { const s = hairSample(surf.hair, n, view, random); return s && { d: s.d, weight: s.weight, kind: 'GLOSSY' }; } });
    return done();
  }
  if (surf.toon) {
    add({ cls: 'D', pick: 1, rough: 1, color: surf.baseColor, at: (l) => by(surf.baseColor, toonValue(surf.toon, n, view, l)), chance: () => toonChance(surf.toon), draw: (random) => { const s = toonSample(surf.toon, n, view, random(), random()); return { d: s.d, weight: by(surf.baseColor, s.k), kind: 'DIFFUSE' }; } });
    return done();
  }
  const nv = v3.dot(n, view);
  if (nv <= 0) return done();
  if (surf.ramp) {
    // A colour for light by how straight it falls (as it is, not dimmed by the angle), or by how near it is to the mirrored view.
    const { colors, power } = surf.ramp;
    const shade = (x) => { const p = clamp01(x) * (colors.length - 1); const i = Math.min(colors.length - 1, Math.floor(p)); const b = colors[Math.min(colors.length - 1, i + 1)]; return colors[i].map((c, k) => Math.max(0, c + (b[k] - c) * (p - i))); };
    const light = times(surf.baseColor, colors.reduce((a, c) => a.map((x, k) => x + Math.max(0, c[k]) / colors.length), [0, 0, 0]));
    if (power === undefined) {
      add({ cls: 'D', pick: Math.max(1e-3, mean(light)), rough: 1, color: light, spread: true, at: (l) => { const c = v3.dot(l, n); return c > 0 ? by(times(surf.baseColor, shade(c)), 1 / Math.PI) : null; }, chance: () => 1 / (2 * Math.PI), draw: (random) => { const c = random(); return { d: around(n, c, 2 * Math.PI * random()), weight: by(times(surf.baseColor, shade(c)), 2), kind: 'DIFFUSE' }; } });
    } else {
      const R = v3.sub(v3.mul(n, 2 * nv), view);
      add({ cls: 'G', pick: Math.max(1e-3, mean(light)), rough: Math.sqrt(Math.sqrt(2 / (power + 2))), color: light,
        at: (l) => { const [c, m] = [v3.dot(l, n), v3.dot(l, R)]; if (c <= 0 || m <= 0) return null; const p = m ** power; return by(times(surf.baseColor, shade(p)), (c * (power + 2) * p) / (2 * Math.PI)); },
        chance: (l) => (v3.dot(l, flat) > 0 ? ((power + 1) * Math.max(0, v3.dot(l, R)) ** power) / (2 * Math.PI) : 0),
        draw: (random) => { const d = around(R, random() ** (1 / (power + 1)), 2 * Math.PI * random()); const c = v3.dot(d, n); if (c <= 0 || v3.dot(d, flat) <= 0) return null; const p = Math.max(0, v3.dot(d, R)) ** power; return { d, weight: by(times(surf.baseColor, shade(p)), (c * (power + 2)) / (power + 1)), kind: 'GLOSSY' }; } });
    }
    return done();
  }
  const rough = clamp01(surf.roughness ?? 0.5);
  const kind = { BECKMANN: 'BECKMANN', ASHIKHMIN_SHIRLEY: 'SHIRLEY' }[surf.distribution] ?? 'GGX';
  const many = (surf.distribution ?? 'MULTI_GGX') === 'MULTI_GGX';
  const base = surf.baseColor;
  const capped = base.map(clamp01);
  let lifted = null;
  const mirrorN = () => (lifted ??= flat === n ? n : liftNormal(flat, view, n));

  /** A lobe that only mirrors: `F` gives the share by the cosine at the small mirror. */
  const mirror = (f, w, F, albedo, color = albedo) => add({
    cls: 'G', pick: mean(times(w, albedo)), rough: f.flat ? 0 : Math.sqrt(Math.sqrt(f.ax * f.ay)), color: times(w, color),
    at: (l) => { const m = mirrored(f, view, l); return m && times(w, by(F(m.c), m.k)); },
    chance: (l) => (v3.dot(l, flat) > 0 ? mirrorChance(f, view, l) : 0),
    draw: (random) => {
      const m = drawMirror(f, view, random(), random());
      if (!m) return null;
      const d = v3.norm(v3.sub(v3.mul(m.h, 2 * m.c), view));
      return v3.dot(d, f.n) > 0 && v3.dot(d, flat) > 0 ? { d, weight: times(w, by(F(m.c), m.keep(d))), kind: 'GLOSSY' } : null;
    },
  });

  // Sheen lies on top.
  if (surf.sheen > 0) {
    const cover1 = clamp01(surf.coat ?? 0);
    const sn = cover1 > 0 && surf.coatNormal ? v3.norm(v3.lerp(n, v3.norm(surf.coatNormal), cover1)) : n;
    const w = by(surf.sheenTint, surf.sheen);
    if (surf.velvet) {
      add({ cls: 'D', pick: mean(w), rough: 1, color: w, at: (l) => by(w, velvet(sn, view, l, surf.sheenRoughness)), chance: () => 1 / (2 * Math.PI), draw: (random) => { const d = around(sn, random(), 2 * Math.PI * random()); return { d, weight: by(w, velvet(sn, view, d, surf.sheenRoughness) * 2 * Math.PI), kind: 'DIFFUSE' }; } });
    } else {
      const s = fibres(sn, view, surf.sheenRoughness ?? 0.5);
      if (s) {
        const all = by(w, s.albedo);
        add({ cls: 'D', pick: mean(all), rough: 1, color: all, at: (l) => by(all, s.at(l)), chance: (l) => (v3.dot(l, flat) > 0 ? s.at(l) : 0), draw: (random) => { const d = s.draw(random(), random()); return v3.dot(d, flat) > 0 ? { d, weight: all, kind: 'DIFFUSE' } : null; } });
        W = by(W, 1 - clamp01(most(all)));
      }
    }
  }
  // Then a clear coat, with a bump of its own or none.
  if (surf.coat > 0 && entering) {
    let cn = surf.coatNormal ? v3.norm(surf.coatNormal) : flat;
    if (v3.dot(cn, view) <= 0) cn = flat;
    cn = liftNormal(flat, view, cn);
    const eta = Math.max(1, surf.coatIor ?? 1.5);
    const r = clamp01(surf.coatRoughness ?? 0.03);
    const cv = Math.max(1e-4, v3.dot(cn, view));
    const f0 = f0Of(eta);
    const share = eta > 1.0001 ? f0 + (1 - f0) * reflectShare(r, cv, eta) : 0;
    if (share && glossy) {
      const w = by(W, surf.coat);
      const up = manyBounces(r, cv, [meanF(eta)])[0];
      mirror(facets(cn, view, { ax: r * r }), w, (c) => { const F = dielectricF(c, eta) * up; return [F, F, F]; }, [share, share, share]);
    }
    W = by(W, 1 - clamp01(surf.coat * share));
    const tint = surf.coatTint ?? ONE;
    if (tint.some((x) => x !== 1)) {
      // Through the coat and back, along the slanted way light takes in it.
      const depth = 1 / Math.sqrt(1 - (1 - cv * cv) / (eta * eta));
      W = W.map((x, k) => x * (1 + (Math.max(0, tint[k]) ** depth - 1) * Math.min(1, surf.coat)));
    }
  }
  cover = W;
  // Light through a thin sheet, spread evenly on the other side.
  if (surf.translucent > 0) {
    const w = times(by(W, surf.translucent), base);
    const back = v3.mul(n, -1);
    add({ cls: 'T', pick: mean(w), rough: 1, color: w, spread: true, at: (l) => { const c = v3.dot(l, back); return c > 0 ? by(w, c / Math.PI) : null; }, chance: (l) => Math.max(0, v3.dot(l, back)) / Math.PI, draw: (random) => ({ d: even(back, random), weight: w, kind: 'DIFFUSE', below: true }) });
    W = by(W, 1 - surf.translucent);
  }
  const metallic = clamp01(surf.metallic ?? 0);
  const transmission = clamp01(surf.transmission ?? 0);
  const grain = metallic > 0 || (metallic < 1 && transmission < 1) ? grainOf(surf, n) : null;
  if (metallic > 0) {
    if (glossy) {
      const f = facets(mirrorN(), view, { ...grain, kind });
      const r = Math.sqrt(Math.sqrt(f.ax * f.ay));
      const w = by(W, metallic);
      if (surf.evenMirror) {
        // The same colour from every side.
        const up = many && kind === 'GGX' ? manyBounces(r, nv, capped) : ONE;
        const F = times(base, up);
        mirror(f, w, () => F, F);
      } else if (surf.schlick) {
        const { f0, f90, power } = surf.schlick;
        const F = (c) => { const k = Math.max(0, 1 - c) ** power; return f0.map((x, i) => x + (f90[i] - x) * k); };
        const r1 = r * r;
        mirror(f, many && kind === 'GGX' ? times(w, manyBounces(r, nv, f0.map((x, i) => x + ((f90[i] - x) * 2) / ((power + 1) * (power + 2))))) : w, F, F(nv + (1 - nv) * r1 * 0.5));
      } else if (surf.conductor) {
        const { n: index, k: take } = surf.conductor;
        const F = (c) => index.map((x, i) => conductorF(x, take[i], c));
        const f0 = F(1);
        const f82 = F(1 / 7);
        const dip = f0.map((x, i) => (7 / ((6 / 7) ** 6)) * (x + (1 - x) * (6 / 7) ** 5 - f82[i]));
        const up = many && kind === 'GGX' ? manyBounces(r, nv, rimMeanF(f0, dip)) : ONE;
        mirror(f, w, (c) => times(F(c), up), F(nv));
      } else {
        const edge = surf.edgeTint ?? (surf.specularTint ? surf.specularTint.map((x) => Math.min(1, x)) : null);
        const dip = edge ? rimDip(capped, edge) : [0, 0, 0];
        const up = many && kind === 'GGX' ? manyBounces(r, nv, rimMeanF(capped, dip)) : ONE;
        const s = reflectShare(r, nv, 1.5);
        mirror(f, w, (c) => times(rimF(capped, dip, c), up), capped.map((x) => x + (1 - x) * s));
      }
    }
    W = by(W, 1 - metallic);
  }
  const ior = Math.max(1e-5, surf.ior ?? 1.45);
  if (transmission > 0 && metallic < 1) {
    const eta = entering ? ior : 1 / ior;
    const f = facets(mirrorN(), view, { ax: rough * rough, kind });
    const through = surf.throughTint ?? capped.map(Math.sqrt);
    const least = f0Of(ior);
    const f0 = surf.reflectTint ? [least, least, least] : by(surf.specularTint ?? ONE, least).map(clamp01);
    const film = surf.thinFilm > 0.1 ? filmed(surf, entering ? surf.thinFilmIor : surf.thinFilmIor / ior, eta, surf.reflectTint ? null : f0) : null;
    /** The shares that come back and go on at a small mirror. */
    const split = (c) => {
      const real = dielectricF(c, eta);
      if (surf.onlyRefract) return [[0, 0, 0], real >= 1 ? [0, 0, 0] : through];
      const R = film && real < 1 ? film(c) : f0.map((x) => x + (1 - x) * clamp01((real - least) / Math.max(1e-9, 1 - least)));
      return [surf.reflectTint ? times(R, surf.reflectTint) : R, R.map((x, k) => Math.max(0, 1 - x) * through[k])];
    };
    const w = times(by(W, transmission), many && kind === 'GGX' && !surf.onlyRefract && Math.abs(eta - 1) > 1e-4 ? manyBounces(rough, nv, through, eta) : ONE);
    const [R0, T0] = split(nv);
    add({
      cls: 'T', pick: Math.max(0.02, mean(times(w, R0)) + mean(times(w, T0))), rough, color: times(w, T0), shine: times(w, R0),
      at: (l) => {
        if (v3.dot(l, f.n) > 0) { const m = mirrored(f, view, l); return m && times(w, by(split(m.c)[0], m.k)); }
        const m = Math.abs(eta - 1) > 1e-3 ? bentThrough(f, view, l, eta) : null;
        return m && times(w, by(split(m.c)[1], m.k));
      },
      chance: (l) => {
        const up = v3.dot(l, f.n) > 0;
        if (v3.dot(l, flat) > 0 !== up) return 0;
        // Through a body as dense as the air light goes straight on.
        if (!up && Math.abs(eta - 1) <= 1e-3) return Infinity;
        const c = up ? Math.max(0, Math.min(1, v3.dot(v3.norm(v3.add(view, l)), view))) : bentThrough(f, view, l, eta)?.c ?? 0;
        const [R, T] = split(c).map(mean);
        const way = up ? R : T;
        return way > 0 ? (way / (R + T)) * mirrorChance(f, view, l, up ? 0 : eta) : 0;
      },
      draw: (random) => {
        const m = drawMirror(f, view, random(), random());
        if (!m) return null;
        const [R, T] = split(m.c);
        const [r, t] = [mean(R), mean(T)];
        if (!(r + t > 0)) return null;
        const back = r / (r + t);
        if (random() < back) {
          const d = v3.norm(v3.sub(v3.mul(m.h, 2 * m.c), view));
          return v3.dot(d, f.n) > 0 && v3.dot(d, flat) > 0 ? { d, weight: times(w, by(R, m.keep(d) / back)), kind: 'GLOSSY' } : null;
        }
        const d = bend(view, m.h, m.c, eta);
        return d && v3.dot(d, f.n) < 0 && v3.dot(d, flat) < 0 ? { d, weight: times(w, by(T, m.keep(d) / (1 - back))), kind: 'TRANSMISSION', below: true } : null;
      },
    });
    W = by(W, 1 - transmission);
  }
  if (most(W) <= 1e-6) return done();
  // The highlight of a clear body, and what it leaves for the colour below.
  const level = Math.max(0, surf.specular ?? 0.5);
  const tint = surf.specularTint ?? ONE;
  const plain = f0Of(ior) * 2 * level;
  const eta = level === 0.5 ? ior : ior < 1 ? 1 / iorOf(plain) : iorOf(plain);
  const film = surf.thinFilm > 0.1;
  if (Math.abs(eta - 1) > 1e-5 || film) {
    const f0 = by(tint, plain).map(clamp01);
    const real0 = f0Of(eta);
    const f = facets(mirrorN(), view, { ...grain, kind });
    const r = Math.sqrt(Math.sqrt(f.ax * f.ay));
    const F = film ? filmed(surf, surf.thinFilmIor, eta, f0) : (c) => { const s = clamp01((dielectricF(c, eta) - real0) / Math.max(1e-9, 1 - real0)); return f0.map((x) => x + (1 - x) * s); };
    const albedo = film ? F(nv) : f0.map((x) => x + (1 - x) * reflectShare(r, nv, eta));
    const s = clamp01((meanF(eta) - real0) / Math.max(1e-9, 1 - real0));
    const up = many && kind === 'GGX' ? manyBounces(r, nv, f0.map((x) => x + (1 - x) * s)) : ONE;
    if (glossy) mirror(f, W, (c) => times(F(c), up), albedo);
    W = by(W, 1 - clamp01(most(albedo)));
  }
  let spread = times(W, base);
  if (surf.subsurface > 0 && entering && !scattered && deep()) {
    const share = clamp01(surf.subsurface);
    const w = by(W, share);
    add({ cls: 'D', pick: mean(times(w, capped)), rough: 1, color: times(w, capped), at: () => null, chance: () => 0, draw: () => ({ under: { albedo: capped, n: mirrorN(), eta: surf.subsurfaceIor ?? eta }, weight: w, kind: 'DIFFUSE' }) });
    spread = by(spread, 1 - share);
  }
  if (most(spread) > 0) {
    const dr = surf.diffuseRoughness > 0 ? clamp01(surf.diffuseRoughness) : 0;
    const value = (l, c) => { const k = roughDiffuse(base, c, nv, v3.dot(l, view), dr); return k.map((x, i) => (base[i] > 0 ? (x * spread[i]) / base[i] : 0)); };
    add({ cls: 'D', pick: mean(spread), rough: 1, color: spread, spread: true, at: (l) => { const c = v3.dot(l, n); return c > 0 ? by(dr ? value(l, c) : spread, c / Math.PI) : null; }, chance: (l) => Math.max(0, v3.dot(l, n)) / Math.PI, draw: (random) => { const d = even(n, random); return { d, weight: dr ? value(d, Math.max(1e-4, v3.dot(d, n))) : spread, kind: 'DIFFUSE' }; } });
  }
  return done();
}

/** How often lobeDraw picks this lobe and, with it, this way: per solid angle. */
/** As smooth as a mirror: rays go off it one way only, and lamps are not looked for in it. */
export const SHARP = 0.01;
const chanceOf = (set, lobe, d) => (lobe.pick / set.pick) * lobe.chance(d);
/** The kind a ray would be of that goes this way from a lobe. */
const kindOf = (lobe, below) => (lobe.cls === 'D' || lobe.spread ? RAY.DIFFUSE : lobe.cls === 'T' && below ? RAY.TRANSMISSION : RAY.GLOSSY);
/**
 * What the lobes send of light from a direction: { diffuse, spec }. A sky's sun in a mirror is left to the rays that bounce there.
 * `chance`: how often this way was picked to look for a lamp that such rays meet as well: each lobe's part is then weighed against its own way of finding it.
 * `rays`: the kinds that meet the lamp, all of them where a ray is of two; `any`: one is enough, as for things.
 */
export function lobeValue(set, light, { disc = false, chance = 0, rays = ALL_RAYS, any = false } = {}) {
  const [diffuse, spec] = [[0, 0, 0], [0, 0, 0]];
  for (const lobe of set.lobes) {
    const even1 = lobe.cls === 'D' || lobe.spread;
    // Mirrors that are smooth (as rays go straight off them, ray.singular) are never looked for: only what bounces there finds a lamp in them.
    if (!even1 && (lobe.rough <= SHARP || (disc && lobe.rough <= 0.1))) continue;
    const below = set.n && v3.dot(light, set.n) < 0;
    if (rays !== ALL_RAYS && !(rays & (kindOf(lobe, below) | (any && even1 && below ? RAY.TRANSMISSION : 0)))) continue;
    const v = lobe.at(light);
    if (!v) continue;
    const share = chance > 0 ? shareOf(chance, chanceOf(set, lobe, light)) : 1;
    const to = even1 ? diffuse : spec;
    for (let k = 0; k < 3; k++) to[k] += v[k] * share;
  }
  return { diffuse, spec };
}
/** A way on: one lobe, as often as it counts. `chance`: how often it goes this way. */
export function lobeDraw(set, random) {
  if (!(set.pick > 0)) return null;
  let u = random() * set.pick;
  let lobe = set.lobes[set.lobes.length - 1];
  for (const l of set.lobes) { if (u < l.pick) { lobe = l; break; } u -= l.pick; }
  const s = lobe.draw(random);
  if (!s) return null;
  const k = set.pick / lobe.pick;
  return { ...s, weight: by(s.weight, k), cls: lobe.cls, rough: lobe.rough, spread: lobe.cls === 'D' || Boolean(lobe.spread), chance: !s.d ? 0 : lobe.cls !== 'D' && !lobe.spread && lobe.rough <= SHARP ? Infinity : chanceOf(set, lobe, s.d) };
}
