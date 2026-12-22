// What an effect looks like at a moment: pure functions from an animation and a time (0 to 1) to a place,
// size, turn, opacity, uncovered part and filter. The catalogue comes from the core (`slide.effects`), which
// also writes it to files; the show, the previews and the video all draw from here.

let CATALOGUE = { entrance: [], emphasis: [], paths: [], transitions: [] };
export function setEffects(c) { if (c?.entrance) CATALOGUE = c; }
export const catalogue = () => CATALOGUE;
/** An effect of the catalogue; an exit is its entrance played backwards. */
export const effectOf = (kind, id) => (kind === 'emphasis' ? CATALOGUE.emphasis : kind === 'path' ? CATALOGUE.paths : CATALOGUE.entrance).find((e) => e.id === id) ?? null;
export const transitionOf = (id) => CATALOGUE.transitions.find((e) => e.id === id) ?? null;

/** A repeatable "random" number (0 to 1) for place `i` of `seed`. */
export function noise(i, seed = 1) {
  const x = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** A track's value at `t`: [[time, value], …] with straight lines between. */
export function track(points, t) {
  if (!points?.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [t1, v1] = points[i - 1]; const [t2, v2] = points[i];
    if (t <= t2) return v1 + ((t - t1) / Math.max(1e-6, t2 - t1)) * (v2 - v1);
  }
  return points[points.length - 1][1];
}

/** Time with a smooth start (`accel`, part of the whole) and end (`decel`). */
export function ease(p, accel = 0, decel = 0) {
  const t = Math.max(0, Math.min(1, p));
  if (!(accel > 0) && !(decel > 0)) return t;
  const a = Math.min(1, Math.max(0, accel)); const d = Math.min(1 - a, Math.max(0, decel));
  const v = 1 / (1 - a / 2 - d / 2);
  if (t < a) return (v * t * t) / (2 * a);
  if (t <= 1 - d) return v * (t - a / 2);
  const left = 1 - t;
  return 1 - (v * left * left) / (2 * d);
}

// ───────────────────────── the uncovered part

const rectPath = (x, y, w, h) => (w > 0 && h > 0 ? `M${x.toFixed(2)} ${y.toFixed(2)}h${w.toFixed(2)}v${h.toFixed(2)}h${(-w).toFixed(2)}z` : '');
const polygon = (pts) => `M${pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}z`;
/** A hole: the whole box and a shape wound the other way (nonzero), so the shape stays covered. */
const around = (w, h, inner) => `M0 0V${h}H${w}V0z${inner}`;
const NAMES = { left: 'l', right: 'r', up: 'u', down: 'd' };

/** Each mask: (t, w, h, option) → the SVG path of what shows; '' shows nothing. */
const MASKS = {
  wipe(t, w, h, dir = 'l') {
    const d = NAMES[dir] ?? dir;
    if (d.length === 2) {
      // From a corner: a slanted edge that sweeps across.
      const s = t * 2; const u = d[0] === 'u'; const l = d[1] === 'l';
      const at = (x, y) => [l ? x * w : (1 - x) * w, u ? y * h : (1 - y) * h];
      const pts = s <= 1 ? [at(0, 0), at(s, 0), at(0, s)] : [at(0, 0), at(1, 0), at(1, s - 1), at(s - 1, 1), at(0, 1)];
      return s <= 0 ? '' : polygon(l === u ? pts : pts.reverse());
    }
    return { l: rectPath(0, 0, w * t, h), r: rectPath(w * (1 - t), 0, w * t, h), u: rectPath(0, 0, w, h * t), d: rectPath(0, h * (1 - t), w, h * t) }[d] ?? rectPath(0, 0, w * t, h);
  },
  barn(t, w, h, how = 'outVertical') {
    const inwards = /^in|In$/.test(how); const across = /vertical/i.test(how);
    if (across) return inwards ? rectPath(0, 0, (w * t) / 2, h) + rectPath(w - (w * t) / 2, 0, (w * t) / 2, h) : rectPath((w * (1 - t)) / 2, 0, w * t, h);
    return inwards ? rectPath(0, 0, w, (h * t) / 2) + rectPath(0, h - (h * t) / 2, w, (h * t) / 2) : rectPath(0, (h * (1 - t)) / 2, w, h * t);
  },
  blinds(t, w, h, how = 'horizontal', n = 6) {
    let d = '';
    for (let i = 0; i < n; i += 1) d += how === 'vertical' ? rectPath((w * i) / n, 0, (w / n) * t, h) : rectPath(0, (h * i) / n, w, (h / n) * t);
    return d;
  },
  checkerboard(t, w, h, how = 'across') {
    const cols = 8; const rows = 6; const cw = w / cols; const ch = h / rows;
    let d = '';
    for (let r = 0; r < rows; r += 1) for (let c = -1; c < cols; c += 1) {
      if (((r + c) & 1) !== 0) continue;
      if (how === 'down') { const y = r * ch; const x = (c < 0 ? 0 : c) * cw; if (c >= 0) d += rectPath(x, y, cw, Math.min(ch, ch * 2 * t)) + (t > 0.5 ? rectPath((c + 1) * cw >= w ? 0 : x + cw, y, cw, ch * 2 * (t - 0.5)) : ''); }
      else { const x0 = c * cw; const x1 = Math.min(w, x0 + cw * 2 * t); const from = Math.max(0, x0); if (x1 > from) d += rectPath(from, r * ch, x1 - from, ch); }
    }
    return d;
  },
  randombar(t, w, h, how = 'horizontal') {
    const n = 48; let d = '';
    for (let i = 0; i < n; i += 1) if (noise(i, 3) < t) d += how === 'vertical' ? rectPath((w * i) / n, 0, w / n + 0.5, h) : rectPath(0, (h * i) / n, w, h / n + 0.5);
    return d;
  },
  strips(t, w, h, to = 'downLeft') {
    const n = 14; const left = /left|^.l$/i.test(to); const down = /^d/i.test(to);
    let d = '';
    for (let r = 0; r < n; r += 1) {
      const row = down ? r : n - 1 - r;
      const len = Math.max(0, Math.min(n, Math.ceil(t * 2 * n) - r));
      d += rectPath(left ? w - (w * len) / n : 0, (h * row) / n, (w * len) / n, h / n + 0.5);
    }
    return d;
  },
  box(t, w, h, how = 'out') {
    const k = how === 'in' ? 1 - t : t;
    const x = (w * (1 - k)) / 2; const y = (h * (1 - k)) / 2;
    return how === 'in' ? around(w, h, rectPath(x, y, w * k, h * k)) : rectPath(x, y, w * k, h * k);
  },
  circle(t, w, h, how = 'out') {
    const k = (how === 'in' ? 1 - t : t) * Math.SQRT1_2; const rx = w * k; const ry = h * k;
    const ring = rx > 0.01 ? `M${w / 2 - rx} ${h / 2}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0z` : '';
    return how === 'in' ? around(w, h, ring) : ring;
  },
  diamond(t, w, h, how = 'out') {
    const k = how === 'in' ? 1 - t : t; const x = w * k; const y = h * k;
    const ring = k > 0 ? polygon([[w / 2, h / 2 - y], [w / 2 + x, h / 2], [w / 2, h / 2 + y], [w / 2 - x, h / 2]]) : '';
    return how === 'in' ? around(w, h, ring) : ring;
  },
  plus(t, w, h, how = 'out') {
    if (how === 'in') { const k = t / 2; return rectPath(0, 0, w * k, h * k) + rectPath(w * (1 - k), 0, w * k, h * k) + rectPath(0, h * (1 - k), w * k, h * k) + rectPath(w * (1 - k), h * (1 - k), w * k, h * k); }
    return rectPath((w * (1 - t)) / 2, 0, w * t, h) + rectPath(0, (h * (1 - t)) / 2, w, h * t);
  },
  wheel(t, w, h, spokes = 1) {
    const back = spokes === 'counter'; const n = Math.max(1, Number(spokes) || 1);
    const R = Math.hypot(w, h); let d = '';
    if (t >= 1) return rectPath(0, 0, w, h);
    for (let i = 0; i < n; i += 1) {
      const a0 = -Math.PI / 2 + (i / n) * Math.PI * 2; const sweep = (t / n) * Math.PI * 2 * (back ? -1 : 1);
      const pts = [[w / 2, h / 2]];
      for (let k = 0; k <= 12; k += 1) pts.push([w / 2 + Math.cos(a0 + (sweep * k) / 12) * R, h / 2 + Math.sin(a0 + (sweep * k) / 12) * R]);
      if (t > 0) d += polygon(back ? pts.reverse() : pts);
    }
    return d;
  },
  wedge(t, w, h) {
    if (t >= 1) return rectPath(0, 0, w, h);
    const R = Math.hypot(w, h); const pts = [[w / 2, h / 2]];
    for (let k = -12; k <= 12; k += 1) { const a = -Math.PI / 2 + (Math.PI * t * k) / 12; pts.push([w / 2 + Math.cos(a) * R, h / 2 + Math.sin(a) * R]); }
    return t > 0 ? polygon(pts) : '';
  },
  dissolve(t, w, h) {
    const cols = 28; const rows = Math.max(4, Math.round((cols * h) / Math.max(1, w))); let d = '';
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (noise(r * cols + c, 7) < t) d += rectPath((w * c) / cols, (h * r) / rows, w / cols + 0.4, h / rows + 0.4);
    return d;
  },
};
/** The path of what a mask shows at `t` in a box of `w` × `h`; null: no such mask. */
export function maskPath(name, t, w, h, option) {
  const m = MASKS[name];
  if (!m) return null;
  return t >= 1 ? rectPath(0, 0, w, h) : t <= 0 ? '' : m(t, w, h, option || undefined);
}

// ───────────────────────── colour and filters

const channels = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? ''); const n = parseInt(m?.[1] ?? '000000', 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const mix = (a, b, t) => { const [p, q] = [channels(a), channels(b)]; return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('')}`; };

/** A CSS filter part of the way from none ("brightness(1.3) saturate(1.4)" at `k`). */
export function filterAt(text, k) {
  if (!text || text === 'none' || k <= 0) return '';
  return text.replace(/([\w-]+)\(([\d.]+)(deg)?\)/g, (m, name, value, unit) => { const base = name === 'hue-rotate' ? 0 : 1; return `${name}(${(base + (Number(value) - base) * k).toFixed(3)}${unit ?? ''})`; });
}

// ───────────────────────── one effect at a moment

const still = () => ({ dx: 0, dy: 0, sx: 1, sy: 1, rot: 0, opacity: 1, clip: null, filter: '' });

/** The entrance a "random" effect stands for (the same one every time for the same element). */
function drawn(anim, box) {
  const fx = effectOf('entrance', anim.effect);
  if (anim.effect !== 'random') return [fx, anim];
  const list = CATALOGUE.entrance.filter((e) => !['random', 'appear', 'credits', 'crawl', 'flashOnce'].includes(e.id));
  const pick = list[Math.floor(noise(Math.round(box.x * 7 + box.y * 13 + box.w), 11) * list.length)] ?? null;
  return [pick, { ...anim, dir: pick?.dirs?.[0] ?? '', option: pick?.opts?.[0] ?? '' }];
}

/**
 * An entrance at `t` (an exit at 1 - t): places in px. `box`: the element's { x, y, w, h } on a slide `W` × `H` (px).
 */
export function entranceAt(anim, t, box, W, H) {
  const s = still();
  const [fx, a] = drawn(anim, box);
  if (!fx) { s.opacity = t; return s; }
  if (fx.id === 'appear') { s.opacity = t > 0 ? 1 : 0; return s; }
  const dir = a.dir || fx.dirs?.[0] || ''; const option = a.option || fx.opts?.[0] || '';
  const part = (name, size) => {
    const v = fx[name];
    if (!v) return 0;
    if (v !== 'off') return track(v, t) * size;
    const k = 1 - t;
    if (name === 'x') return dir.includes('l') ? -(box.x + box.w) * k : dir.includes('r') ? (W - box.x) * k : 0;
    return dir.includes('u') ? -(box.y + box.h) * k : dir.includes('d') ? (H - box.y) * k : 0;
  };
  s.dx = part('x', W); s.dy = part('y', H);
  if (fx.id === 'credits') s.dy = (1 - t) * (H - box.y) - t * (box.y + box.h);
  if (fx.w) s.sx = track(fx.w, t);
  if (fx.h) s.sy = track(fx.h, t);
  if (fx.r) s.rot = track(fx.r, t);
  if (fx.o) s.opacity = track(fx.o, t);
  if (fx.id === 'flashOnce') s.opacity = t > 0 && t < 1 ? 1 : 0;
  if (fx.id === 'swivel' && option === 'vertical') [s.sx, s.sy] = [1, s.sx];
  if (fx.id === 'stretch' && option !== 'across') {
    if (option === 'l' || option === 'r') s.dx = (option === 'l' ? -1 : 1) * (box.w * (1 - t)) / 2;
    else { [s.sx, s.sy] = [1, t]; s.dy = (option === 'u' ? -1 : 1) * (box.h * (1 - t)) / 2; }
  }
  if (fx.id === 'zoomBasic') {
    if (option === 'out') { s.sx = 5 - 4 * t; s.sy = s.sx; }
    if (option === 'inCenter') { s.dx = (W / 2 - box.x - box.w / 2) * (1 - t); s.dy = (H / 2 - box.y - box.h / 2) * (1 - t); }
  }
  const filter = /^(\w+)(?:\(([^)]*)\))?$/.exec(fx.f ?? '');
  if (filter?.[1] === 'fade') s.opacity *= Math.min(1, t * (fx.x || fx.y || fx.w || fx.r ? 1.6 : 1));
  else if (filter?.[1] === 'slide') {
    // In from behind its own edge: moved by its size and cut to its box.
    const mx = dir === 'l' ? -box.w * (1 - t) : dir === 'r' ? box.w * (1 - t) : 0;
    const my = dir === 'u' ? -box.h * (1 - t) : dir === 'd' ? box.h * (1 - t) : 0;
    s.dx += mx; s.dy += my;
    s.clip = { name: 'shift', mx, my };
  } else if (filter) {
    const arg = (filter[2] ?? '').replace('{d}', dir).replace('{o}', option);
    if (t < 1) s.clip = { name: filter[1], t: fx.id === 'bounce' ? Math.min(1, t * 4) : t, option: fx.id === 'bounce' ? 'u' : arg };
  }
  return s;
}

/** An emphasis at `t`: what moves; `look` (how much of a change of the element itself is there) is for `changed`. */
export function emphasisAt(anim, t) {
  const s = still();
  const fx = effectOf('emphasis', anim.effect);
  if (!fx) return s;
  const amount = Number(anim.amount) || 0;
  const back = fx.back ? Math.sin(Math.PI * t) : t;
  if (fx.s) { s.sx = track(fx.s, t); s.sy = s.sx; }
  if (fx.scale) {
    const k = 1 + ((amount || fx.scale) / 100 - 1) * t;
    s.sx = anim.option === 'vertical' ? 1 : k; s.sy = anim.option === 'horizontal' ? 1 : k;
  }
  if (fx.h) s.sy = track(fx.h, t);
  if (fx.turn) s.rot = (amount || fx.turn) * t;
  if (fx.r) s.rot = track(fx.r, t);
  if (fx.o) s.opacity = track(fx.o, t);
  if (fx.y) s.dyPart = track(fx.y, t);
  if (fx.opacity !== undefined) s.opacity = 1 - (amount || fx.opacity) / 100;
  if (fx.css?.length) s.filter = filterAt(fx.css[1], fx.css.length > 2 ? Math.sin(Math.PI * t) : t);
  if (fx.color || fx.font || fx.bold || fx.under || fx.id === 'fontStyle' || fx.id === 'changeFont') s.look = back;
  return s;
}

/** The element itself part of the way (`k`) through an emphasis that changes its colours or letters. */
export function changed(el, anim, k) {
  const fx = effectOf('emphasis', anim.effect);
  if (!fx || !(k > 0)) return el;
  const out = JSON.parse(JSON.stringify(el));
  const color = anim.color || '#ff0000';
  const bodies = [];
  const gather = (x) => { if (x.text) bodies.push(x.text); for (const row of x.table?.rows ?? []) for (const c of row) if (c.text) bodies.push(c.text); x.children?.forEach(gather); };
  gather(out);
  const runs = (fn) => { for (const b of bodies) for (const p of b.paragraphs ?? []) for (const r of p.runs ?? []) fn(r, p); };
  if (fx.color === 'fillcolor') {
    const fill = (x) => { if (x.children?.length && !x.fill) x.children.forEach(fill); else if (x.type !== 'line') { const from = x.fill?.color ?? x.fill?.stops?.[0]?.color ?? '#ffffff'; x.fill = { ...(x.fill?.type === 'solid' ? x.fill : {}), type: 'solid', color: mix(from, color, fx.back ? k : k) }; } };
    fill(out);
  } else if (fx.color === 'stroke.color') out.line = { width: 1, ...(out.line ?? {}), color: mix(out.line?.color ?? '#000000', color, k) };
  else if (fx.color === 'style.color') {
    const unit = { brushColor: /\s+|\S+/g, colorWave: /[\s\S]/gu }[fx.id];
    if (!unit) runs((r) => { r.color = mix(r.color ?? '#000000', color, k); });
    else {
      // The colour runs over the text word by word, or letter by letter.
      let total = 0; runs((r) => { total += ((r.text ?? '').match(unit) ?? []).filter((x) => x.trim()).length; });
      let left = Math.ceil(total * k);
      for (const b of bodies) for (const p of b.paragraphs ?? []) p.runs = (p.runs ?? []).flatMap((r) => {
        if (r.field || left <= 0) return [r];
        let at = 0;
        for (const x of (r.text ?? '').match(unit) ?? []) { if (x.trim()) { if (left <= 0) break; left -= 1; } at += x.length; }
        return [{ ...r, text: r.text.slice(0, at), color }, ...(at < r.text.length ? [{ ...r, text: r.text.slice(at) }] : [])];
      });
    }
  }
  if (fx.font) { const f = 1 + ((Number(anim.amount) || fx.font) / 100 - 1) * k; runs((r) => { r.size = (r.size ?? 18) * f; }); }
  if (fx.id === 'fontStyle') runs((r) => { r[anim.option || 'bold'] = true; });
  if (fx.id === 'changeFont') runs((r) => { r.font = anim.option || 'Arial'; r.fontEa = anim.option || 'Arial'; });
  if (fx.bold && k > 0.2) runs((r) => { r.bold = true; });
  if (fx.under) runs((r) => { r.underline = true; });
  return out;
}

// ───────────────────────── motion paths

const PATHS = new Map();
/** The place (points) a motion path has reached at `t`: [x, y, length]. */
export function pathAt(d, t) {
  let pts = PATHS.get(d);
  if (!pts) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pts = [[0, 0]];
    try {
      path.setAttribute('d', d || 'M0 0');
      const len = path.getTotalLength(); const n = 120;
      pts = Array.from({ length: n + 1 }, (_, i) => { const p = path.getPointAtLength((len * i) / n); return [p.x, p.y]; });
    } catch { /* not a path */ }
    if (PATHS.size > 200) PATHS.clear();
    PATHS.set(d, pts);
  }
  const at = Math.max(0, Math.min(1, t)) * (pts.length - 1);
  const i = Math.floor(at); const j = Math.min(pts.length - 1, i + 1);
  return [pts[i][0] + (pts[j][0] - pts[i][0]) * (at - i), pts[i][1] + (pts[j][1] - pts[i][1]) * (at - i)];
}

// ───────────────────────── when things play

/** Seconds one run of an animation takes, its repeats and returns included (until something: once). */
export function lengthOf(a, parts = 1) {
  const dur = Math.max(a.duration ?? 0.5, 0);
  const one = dur * (1 + Math.max(0, parts - 1) * ((a.partDelay ?? 10) / 100)) * (a.reverse ? 2 : 1);
  return one * (a.until ? 1 : Math.max(1, a.repeat || 1));
}

/**
 * A slide's animations as steps. `count(el, anim)` says how many stages one has (its paragraphs, a chart's
 * parts), `joined(el, anim, stage)` whether a stage comes with the one before it (a deeper paragraph). Returns { main: [step], clicks: Map(element id → [step]), marks: Map("id|bookmark" → [step]) };
 * a step is { auto, items: [{ el, a, stage, stages, begin }], length } with times in seconds.
 */
export function planOf(slide, count = () => 1, parts = () => 1, joined = () => false) {
  const all = [];
  for (const el of slide.elements ?? []) for (const a of el.anim ?? []) all.push({ el, a, n: all.length });
  all.sort((p, q) => (p.a.order ?? p.n) - (q.a.order ?? q.n) || p.n - q.n);
  const schedule = (list) => {
    const steps = [];
    let group = 0;
    const place = (el, a, trigger, stage, stages) => {
      if (trigger === 'click' || !steps.length) { steps.push({ auto: trigger !== 'click', items: [], length: 0 }); group = 0; }
      const step = steps[steps.length - 1];
      if (trigger === 'after') group = step.length;
      const begin = group + (a.delay ?? 0);
      step.items.push({ el, a, stage, stages, begin });
      step.length = Math.max(step.length, begin + lengthOf(a, parts(el, a, stage)));
    };
    for (const { el, a } of list) {
      const n = Math.max(1, count(el, a));
      for (let k = 0; k < n; k += 1) place(el, a, k && joined(el, a, k) ? 'with' : a.trigger ?? 'click', k, n);
    }
    return steps;
  };
  const by = (key) => { const m = new Map(); for (const x of all) { const k = key(x.a); if (k) m.set(k, [...(m.get(k) ?? []), x]); } for (const [k, v] of m) m.set(k, schedule(v)); return m; };
  return {
    main: schedule(all.filter(({ a }) => !a.onClick)),
    clicks: by((a) => (a.onClick && !a.bookmark ? a.onClick : '')),
    marks: by((a) => (a.onClick && a.bookmark ? `${a.onClick}|${a.bookmark}` : '')),
  };
}
