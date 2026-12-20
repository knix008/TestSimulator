// Composition of USD layers into one stage, in USD's order of strength: what a prim says itself (its layer, then the layers below it), the classes it inherits, its chosen variants, its references, its payloads
// and what it specializes; each brings the prims under it along, moved to their new place and time.

const tidy = (path) => { const out = []; for (const p of path.replace(/\\/g, '/').split('/')) { if (p === '..' && out.length && out.at(-1) !== '..') out.pop(); else if (p && p !== '.') out.push(p); } return out.join('/'); };
const folderOf = (name) => name.slice(0, name.lastIndexOf('/') + 1);
const listed = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** Finds files by the name a layer calls them: beside the layer, as it is written, or any file of the same name. */
export function fileShelf(files) {
  const held = new Map();
  for (const [name, bytes] of files) held.set(tidy(name), bytes);
  const last = new Map();
  for (const name of held.keys()) { const short = name.split('/').pop(); if (!last.has(short)) last.set(short, name); }
  return {
    names: () => [...held.keys()],
    /** [the name it is held under, its bytes], or null. */
    find(from, asset) {
      const inside = /^(.*?)\[(.*)\]$/.exec(asset);
      const name = tidy(inside ? inside[1] : asset);
      for (const key of [tidy(folderOf(from) + name), name, last.get(name.split('/').pop())]) if (key && held.has(key)) return [key, held.get(key), inside?.[2] ?? null];
      return null;
    },
  };
}

/** Edits of a list, weakest first: what is said outright, then taken away, put before and put after. */
function edited(specs, read) {
  let out = [];
  const same = (a, b) => (typeof a === 'object' ? a.asset === b.asset && a.path === b.path : a === b);
  for (const spec of [...specs].reverse()) {
    const list = read(spec);
    if (!list) continue;
    if (list.explicit) { out = [...list]; continue; }
    const gone = list.deleted ?? [];
    out = out.filter((x) => !gone.some((g) => same(g, x)) && !list.some((y) => same(y, x)));
    const after = list.filter((x) => list.after?.includes(x));
    out = [...list.filter((x) => !after.includes(x)), ...out, ...after];
  }
  return out;
}

/**
 * `open(bytes, name)` reads a file into an unjoined stage ({ meta, prims, files? }). `instances`: prims that are the same instance are told once, the others with `prototype`, the path of the first.
 * The result: { meta, prims, missing, files, fetch(layer, asset) → bytes }; each attribute knows the layer that says it.
 */
export function composeStage(first, { name = '', files = new Map(), open, instances = false } = {}) {
  const outside = fileShelf(files);
  const missing = [];
  const layers = new Map();
  let counter = 0;
  const layer = (stage, key, shelf) => ({ stage, name: key, shelf, id: ++counter });
  const rootLayer = layer(first, name.replace(/^.*[\\/]/, (m) => m), first.files?.size ? fileShelf(first.files) : outside);
  const told = (asset) => { const plain = asset.replace(/\\/g, '/').replace(/^\.\//, ''); if (!missing.includes(plain)) missing.push(plain); };
  const look = (from, asset) => { const own = from.shelf.find(from.name, asset); return own ? [...own, from.shelf] : from.shelf === outside ? null : (() => { const far = outside.find('', asset); return far ? [...far, outside] : null; })(); };
  const layerOf = (from, asset) => {
    const found = look(from, asset);
    if (!found) { told(asset); return null; }
    const [key, bytes, inner, shelf] = found;
    const id = `${shelf === outside ? '' : 'in:'}${key}|${inner ?? ''}`;
    if (!layers.has(id)) {
      let made = null;
      try { const stage = open(bytes, inner); made = layer(stage, stage.files?.size ? stage.mainName ?? '' : key, stage.files?.size ? fileShelf(stage.files) : shelf); } catch { told(asset); }
      layers.set(id, made);
    }
    return layers.get(id);
  };
  // Layers of another speed have their times stretched.
  const rateOf = (l) => l.stage.meta?.timeCodesPerSecond || l.stage.meta?.framesPerSecond || 24;
  const stacks = new Map();
  /** A layer and the layers below it: [{ layer, offset, scale }]. */
  const stackOf = (top) => {
    if (stacks.has(top)) return stacks.get(top);
    const out = [];
    const add = (l, offset, scale, trail) => {
      out.push({ layer: l, offset, scale });
      const offsets = l.stage.meta?.subLayerOffsets;
      listed(l.stage.meta?.subLayers).forEach((s, i) => {
        const sub = layerOf(l, s.asset ?? s);
        if (!sub || trail.includes(sub)) return;
        const [o, k] = [s.offset ?? offsets?.[i]?.[0] ?? 0, (s.scale ?? offsets?.[i]?.[1] ?? 1) * (rateOf(l) / rateOf(sub))];
        add(sub, offset + o * scale, scale * k, [...trail, sub]);
      });
    };
    add(top, 0, 1, [top]);
    stacks.set(top, out);
    return out;
  };

  // A context: where specs stand. { stack, path, map (its path → the stage's, or null), pick (a variant chosen further out), offset, scale, outer, trail }
  const under = (p, at) => p === at || p.startsWith(`${at}/`) || p.startsWith(`${at}.`);
  const own = (ctx) => ctx.stack.flatMap((s) => { const spec = s.layer.stage.prims.get(ctx.path); return spec ? [{ spec, ctx, level: ctx.level, layer: s.layer, offset: ctx.offset + s.offset * ctx.scale, scale: ctx.scale * s.scale }] : []; });
  const enter = (ctx, stack, path, more) => {
    const key = `${stack[0].layer.id}|${path}`;
    if (ctx.trail.includes(key) || ctx.trail.length > 60) return [];
    const next = { ...ctx, ...more, stack, path, trail: [...ctx.trail, key] };
    return expand(own(next), next);
  };
  /** Specs of one place with everything they bring in, strongest first. */
  function expand(mine, ctx) {
    if (!mine.length) return [];
    const out = [...mine];
    const specs = mine.map((m) => m.spec);
    const pick = (set) => { const far = ctx.pick(set); if (far != null) return far; for (const s of specs) { const v = s.meta?.variants?.[set]; if (v != null) return v.value ?? v; } return null; };
    const classes = (key) => edited(specs, (s) => s.meta?.[key]).flatMap(({ path }) => {
      const map = (p) => (under(p, path) ? ctx.map(ctx.path + p.slice(path.length)) : ctx.map(p));
      const far = [];
      // The same class further out says it stronger than the reference that brought it here.
      for (let [c, at] = [ctx, path]; c.outer; c = c.outer) {
        const o = c.outer;
        const q = c.outward(at);
        if (q == null) break;
        if (o.stack !== c.stack || q !== at) far.unshift(...enter({ ...o, trail: ctx.trail }, o.stack, q, { map: (p) => (under(p, q) ? ctx.map(ctx.path + p.slice(q.length)) : o.map(p)), pick }).map((x) => ({ ...x, level: o.level, far: true })));
        at = q;
      }
      return [...far, ...enter(ctx, ctx.stack, path, { map, pick })];
    });
    out.push(...classes('inherits'));
    const sets = new Set(mine.flatMap((m) => Object.keys(m.spec.variantSets ?? {})));
    for (const set of sets) {
      const chosen = pick(set);
      const holders = mine.flatMap((m) => { const spec = m.spec.variantSets?.[set]?.[chosen]; return spec ? [{ ...m, spec }] : []; });
      if (holders.length) out.push(...expand(holders, { ...ctx, pick }));
      if (holders.length) (ctx.chosen ??= []).push(`${set}=${chosen}`);
    }
    for (const key of ['references', 'payload']) {
      for (const arc of edited(specs, (s) => { const v = s.meta?.[key]; return v == null ? null : Array.isArray(v) ? v : Object.assign([v], { explicit: true }); })) {
        if (!arc?.asset && !arc?.path) continue;
        const from = mine.find((m) => listed(m.spec.meta?.[key]).some((a) => a.asset === arc.asset && a.path === arc.path)) ?? mine[0];
        const target = arc.asset ? layerOf(from.layer, arc.asset) : null;
        if (arc.asset && !target) continue;
        const stack = target ? stackOf(target) : ctx.stack;
        const top = target ?? ctx.stack[0].layer;
        const path = arc.path ?? (top.stage.meta?.defaultPrim ? `/${String(top.stage.meta.defaultPrim).replace(/^\//, '')}` : top.stage.prims.get('/')?.children[0]?.path);
        if (!path) continue;
        const map = (p) => (under(p, path) ? ctx.map(ctx.path + p.slice(path.length)) : target ? null : ctx.map(p));
        const outward = (p) => (under(p, path) ? ctx.path + p.slice(path.length) : p);
        out.push(...enter(ctx, stack, path, { map, pick, outward, outer: ctx, level: ctx.level + 1, offset: from.offset + (arc.offset ?? 0) * from.scale, scale: from.scale * (arc.scale ?? 1) * (target ? rateOf(from.layer) / rateOf(target) : 1) }));
      }
    }
    out.push(...classes('specializes').map((x) => ({ ...x, level: Infinity })));
    return settle(out);
  }
  /** Classes said further out go before what came by a reference. */
  function settle(list) {
    const out = list.filter((x) => !x.far);
    if (out.length === list.length) return list;
    const placed = new Map();
    for (const x of list) if (x.far) { const at = out.findIndex((y) => !placed.has(y) && y.level > x.level); placed.set(x, 1); out.splice(at < 0 ? out.length : at, 0, x); }
    return out;
  }

  const prims = new Map();
  const result = { meta: first.meta ?? {}, prims, missing, files: first.files?.size ? first.files : files, fetch: (from, asset) => look(from ?? rootLayer, asset)?.[1] ?? null, rootLayer };
  const seen = new Map(); // what an instance is made of → the first one
  const first_ = (list, read) => { for (const x of list) { const v = read(x); if (v != null && v !== '') return v; } return null; };
  function join(path, parent, name_, list) {
    const prim = { path, name: name_, type: first_(list, (o) => o.spec.type) ?? '', specifier: first_(list, (o) => (o.spec.specifier === 'over' ? null : o.spec.specifier)) ?? 'over', parent, children: [], attrs: new Map(), rels: new Map(), meta: {} };
    const { meta } = prim;
    for (const o of list) for (const [k, v] of Object.entries(o.spec.meta ?? {})) if (meta[k] == null && v != null && !['references', 'payload', 'inherits', 'specializes', 'variantSets', 'apiSchemas', 'variants'].includes(k)) meta[k] = v;
    const schemas = edited(list.map((o) => o.spec), (s) => s.meta?.apiSchemas);
    if (schemas.length) meta.apiSchemas = schemas;
    const picked = {};
    for (const o of list) for (const [set, v] of Object.entries(o.spec.meta?.variants ?? {})) picked[set] ??= v.value ?? v;
    if (Object.keys(picked).length) meta.variants = picked;
    for (const o of list) {
      const time = (t) => t * o.scale + o.offset;
      const moved = (p) => { const dot = p.indexOf('.', p.lastIndexOf('/')); const at = o.ctx.map(dot > 0 ? p.slice(0, dot) : p); return at == null ? null : at + (dot > 0 ? p.slice(dot) : ''); };
      for (const [key, a] of o.spec.attrs) {
        let mine = prim.attrs.get(key);
        if (!mine) { mine = { value: null, samples: null, connect: null, interpolation: null }; prim.attrs.set(key, mine); }
        if (!mine.said && (a.value != null || a.samples || a.blocked)) { mine.said = true; mine.value = a.value ?? null; mine.samples = a.samples?.map(([t, v]) => [time(t), v]) ?? null; mine.layer = o.layer; if (a.blocked) mine.value = null; }
        if (!mine.connect && a.connect) mine.connect = a.connect.map(moved).filter(Boolean);
        for (const [k, v] of Object.entries(a)) if (!['value', 'samples', 'connect', 'blocked'].includes(k) && v != null && mine[k] == null) mine[k] = v;
      }
      for (const key of o.spec.rels.keys()) if (!prim.rels.has(key)) prim.rels.set(key, null);
    }
    for (const key of prim.rels.keys()) {
      prim.rels.set(key, edited(list, (o) => { const l = o.spec.rels.get(key); if (!l) return null; const move = (p) => { const dot = p.indexOf('.', p.lastIndexOf('/')); const at = o.ctx.map(dot > 0 ? p.slice(0, dot) : p); return at == null ? null : at + (dot > 0 ? p.slice(dot) : ''); }; const out = l.map(move).filter(Boolean); return Object.assign(out, { explicit: l.explicit ?? (!l.edit), deleted: l.deleted?.map(move) }); }).map((p) => p));
    }
    for (const a of prim.attrs.values()) delete a.said;
    prims.set(path, prim);
    return prim;
  }
  function walk(prim, list) {
    if (prim.meta.active === false) { prims.delete(prim.path); return false; }
    if (instances && prim.meta.instanceable) {
      const key = list.filter((o) => o.ctx.path !== prim.path || o.ctx.stack[0].layer !== rootLayer).map((o) => `${o.layer.id}|${o.ctx.path}|${o.ctx.chosen?.join() ?? ''}|${o.offset}|${o.scale}`).join(';');
      if (key) { if (seen.has(key)) { prim.prototype = seen.get(key); return true; } seen.set(key, prim.path); prim.prototype = prim.path; }
    }
    const names = new Set();
    for (const o of [...list].reverse()) for (const c of o.spec.children) names.add(c.name);
    for (const child of names) {
      const path = prim.path === '/' ? `/${child}` : `${prim.path}/${child}`;
      const groups = new Map();
      for (const o of list) {
        const spec = o.spec.children.find((c) => c.name === child);
        if (!spec) continue;
        if (!groups.has(o.ctx)) groups.set(o.ctx, []);
        groups.get(o.ctx).push({ ...o, spec });
      }
      const specs = [...groups.values()].flat().map((o) => o.spec);
      const pick = (set) => { for (const s of specs) { const v = s.meta?.variants?.[set]; if (v != null) return v.value ?? v; } return null; };
      const all = [...groups].flatMap(([ctx, mine]) => { const next = { ...ctx, chosen: null, path: ctx.path === '/' ? `/${child}` : `${ctx.path}/${child}`, pick }; return expand(mine.map((m) => ({ ...m, ctx: next })), next); });
      const ordered = settle(all);
      const made = join(path, prim.path, child, ordered);
      if (walk(made, ordered)) prim.children.push(made);
    }
    return true;
  }
  const base = { stack: stackOf(rootLayer), path: '/', map: (p) => p, pick: () => null, offset: 0, scale: 1, outer: null, outward: (p) => p, level: 0, trail: [] };
  const top = own(base);
  walk(join('/', null, '', top), top);
  return result;
}
