// What scripts see of the points of curves, lattices, metaballs, hair curves and point clouds, and of attributes. bpyapi.js lends the tools it is built with.
import { HANDLE_KINDS, isBezier, readPoints, settleSpline, writePoints } from './curveedit.js';
import { CURVE_TYPES, hairData, partOf, rebuild, setCurveType, storePart, withSelection } from './haircurves.js';
import { curveCount } from './gn/curves.js';
import { domainSize, joinParts } from './gn/geometry.js';
import * as N from './namedvalues.js';

const KNOT = 1;
export function createCurveApi(ctx, { facade, list, vec, fill, M, raise, raw, alias, wrapObject, getObject, touch }) {
  const changed = () => { for (const o of ctx.doc.objects) if (o.type === 'CURVES' || o.type === 'POINTCLOUD') o.data._rev = (o.data._rev ?? 0) + 1; touch(ctx); };

  // ─────────────── splines
  const bits = (s, i, bit, on) => { if (on === undefined) return Boolean((s.sel?.[i] ?? 0) & bit); s.sel ??= s.points.map(() => 0); s.sel[i] = on ? s.sel[i] | bit : s.sel[i] & ~bit; if (!s.sel.some(Boolean)) delete s.sel; changed(); return on; };
  const number = (s, key, i, plain, value) => { if (value === undefined) return s[key]?.[i] ?? plain; s[key] ??= s.points.map(() => plain); s[key][i] = Number(value); if (s[key].every((x) => x === plain)) delete s[key]; changed(); return value; };
  /** A control point: of a Bézier spline with its handles, of others with its weight as the fourth number. */
  const pointOf = (s, i) => {
    const handle = (side) => ({ get: () => vec(s.handles?.[i]?.[side] ?? [...s.points[i]].slice(0, 3)), set: (v) => { if (!s.handles) writePoints(s, readPoints(s)); fill(s.handles[i][side], v); changed(); } });
    const kind = (side) => ({ get: () => s.handleTypes?.[i]?.[side] ?? (s.handles ? 'FREE' : 'AUTO'), set: (v) => { if (!HANDLE_KINDS.includes(v)) raise('TypeError', `enum "${v}" not found in (${HANDLE_KINDS.join(', ')})`); if (!isBezier(s)) return; writePoints(s, readPoints(s)); s.handleTypes[i][side] = v; settleSpline(s); changed(); } });
    const knot = { get: () => bits(s, i, KNOT), set: (v) => bits(s, i, KNOT, Boolean(v)) };
    return Object.defineProperties({ index: i }, {
      co: { get: () => vec(s.points[i]), set: (v) => { fill(s.points[i], v); if (s.points[i].length < 4 && v.length > 3 && Number(v[3]) !== 1 && !isBezier(s)) s.points[i][3] = Number(v[3]); if (s.handleTypes) settleSpline(s); changed(); } }, weight: { get: () => s.points[i][3] ?? 1, set: (v) => { s.points[i][3] = Number(v); changed(); } },
      handle_left: handle(0), handle_right: handle(1), handle_left_type: kind(0), handle_right_type: kind(1),
      radius: { get: () => number(s, 'radius', i, 1), set: (v) => number(s, 'radius', i, 1, v) }, tilt: { get: () => number(s, 'tilt', i, 0), set: (v) => number(s, 'tilt', i, 0, v) }, weight_softbody: { get: () => number(s, 'goal', i, 0.01), set: (v) => number(s, 'goal', i, 0.01, v) },
      select: knot, select_control_point: knot, select_left_handle: { get: () => bits(s, i, 2), set: (v) => bits(s, i, 2, Boolean(v)) }, select_right_handle: { get: () => bits(s, i, 4), set: (v) => bits(s, i, 4, Boolean(v)) }, hide: { get: () => Boolean(s.hide?.[i]), set: (v) => { s.hide ??= s.points.map(() => 0); s.hide[i] = v ? 1 : 0; changed(); } },
    });
  };

  // ─────────────── attributes
  const typeName = (type) => `${{ FLOAT: 'Float', INT: 'Int', BOOLEAN: 'Bool', FLOAT_VECTOR: 'FloatVector', FLOAT_COLOR: 'FloatColor', BYTE_COLOR: 'ByteColor', FLOAT2: 'Float2', INT8: 'ByteInt', STRING: 'String', INT16_2D: 'Short2', INT32_2D: 'Int2', QUATERNION: 'Quaternion', FLOAT4X4: 'Float4x4' }[type] ?? 'Float'}Attribute`;
  /** The values of an attribute, each with `value`, `vector` or `color`, as its type has it. Written ones go back to the object. */
  const valuesOf = (o, a) => {
    const colours = o.type === 'MESH' && o.data.colors && N.colorNameOf(o.data) === a.name; const rec = N.getValue(o, a.name); const n = rec.values.length; const back = (i, v) => { if (colours) o.data.colors[i] = v[3] === 1 ? v.slice(0, 3) : [...v]; changed(); };
    const keys = a.color || /COLOR$/.test(a.type) ? ['color'] : ['FLOAT_VECTOR', 'FLOAT2'].includes(a.type) ? ['vector'] : ['value'];
    const view = (i) => { const many = Array.isArray(rec.values[i]); const get = () => (many ? vec(rec.values[i]) : rec.values[i]); const set = (v) => { if (many) { fill(rec.values[i], v); back(i, rec.values[i]); } else { rec.values[i] = a.type === 'BOOLEAN' ? Boolean(v) : a.type === 'STRING' ? String(v) : /^INT/.test(a.type) ? Math.trunc(Number(v)) : Number(v); changed(); } }; return Object.defineProperties({}, Object.fromEntries([...keys, ...(keys[0] === 'color' ? ['color_srgb'] : [])].map((k) => [k, { get, set, enumerable: true }]))); };
    return list(Array.from({ length: n }, (_, i) => view(i)), {
      foreach_get: M('foreach_get', ['attr', 'seq'], ({ seq }) => { rec.values.flat().forEach((x, i) => { seq[i] = x; }); }),
      foreach_set: M('foreach_set', ['attr', 'seq'], ({ seq }) => { const w = Array.isArray(rec.values[0]) ? rec.values[0].length : 1; for (let i = 0; i < n; i++) if (w === 1) rec.values[i] = a.type === 'BOOLEAN' ? Boolean(seq[i]) : Number(seq[i]); else { for (let k = 0; k < w; k++) rec.values[i][k] = Number(seq[i * w + k]); back(i, rec.values[i]); } changed(); }),
    });
  };
  const attribute = (o, a) => Object.defineProperties({ [NAMED]: a.name }, {
    name: { enumerable: true, get: () => a.name, set: (v) => { const next = N.renameValue(o, a.name, String(v)); if (next) a.name = next; changed(); } }, domain: { enumerable: true, get: () => a.domain }, data_type: { enumerable: true, get: () => a.type }, is_required: { get: () => Boolean(a.fixed) }, is_internal: { get: () => false }, bl_rna_name: { get: () => typeName(a.type) }, data: { enumerable: true, get: () => valuesOf(o, a) },
  });
  const NAMED = Symbol('attribute');
  /** `tints`: only the colours, with the active and the rendered one. */
  const attributesOf = (data, type, tints = false, usual = {}) => {
    const o = { type, data }; const all = () => (tints ? N.colorsOf(o) : N.listValues(o)); const wrap = (a) => (a ? attribute(o, a) : null); const of = (x) => x?.[NAMED] ?? raw(x)?.[NAMED] ?? x?.name ?? x;
    const pick = (get, key) => ({ get: () => wrap(get(o)), set: (v) => { if (key) data[key] = of(v); else (tints ? N.setActiveColor : N.setActiveValue)(o, of(v)); changed(); } });
    const index = (get, put) => ({ get: () => all().findIndex((a) => a.name === get(o)?.name), set: (i) => { const a = all()[Number(i)]; if (a) put(a.name); changed(); } });
    return list(all().map(wrap), {
      active: pick(tints ? N.activeColor : N.activeValue), active_index: index(tints ? N.activeColor : N.activeValue, (name) => (tints ? N.setActiveColor : N.setActiveValue)(o, name)), active_color: pick(N.activeColor), active_color_index: index(N.activeColor, (name) => N.setActiveColor(o, name)), active_color_name: { get: () => N.activeColor(o)?.name ?? '', set: (v) => { N.setActiveColor(o, v); changed(); } },
      render_color_index: index(N.renderedColor, (name) => { data.renderColor = name; }), default_color_name: { get: () => N.renderedColor(o)?.name ?? '', set: (v) => { data.renderColor = v; changed(); } },
      new: M('new', ['name', 'type', 'domain'], ({ name = 'Attribute', type: kind = usual.type ?? 'FLOAT', domain = usual.domain ?? 'POINT' }) => { const own = N.addValue(o, { name, type: kind, domain, value: tints ? [1, 1, 1, 1] : null }); if (!own) raise('RuntimeError', `Error: an attribute of type ${kind} cannot be on ${domain}`); changed(); return wrap(N.listValues(o).find((a) => a.name === own)); }),
      remove: M('remove', ['attribute'], ({ attribute: a }) => { if (!N.removeValue(o, of(a))) raise('RuntimeError', 'Error: this attribute cannot be removed'); changed(); }),
    });
  };
  const attributes = (type) => ({ attributes: { get: (d) => attributesOf(d, type) }, ...(type === 'MESH' ? { color_attributes: { get: (d) => attributesOf(d, type, true) }, vertex_colors: { get: (d) => attributesOf(d, type, true, { type: 'BYTE_COLOR', domain: 'CORNER' }) } } : {}) });

  // ─────────────── hair curves and point clouds
  const entry = (d, name, i, plain, set) => { const a = d.attributes[name]; if (set === undefined) return a ? a.values[i] : plain; if (!a) return undefined; a.values[i] = set; changed(); return set; };
  const own = (d, name, type, plain, n) => { d.attributes[name] ??= { domain: 'POINT', type, values: Array.from({ length: n }, () => plain) }; };
  const points = (d) => d.attributes.position?.values ?? [];
  const point = (d, i) => Object.defineProperties({ index: i }, { position: { enumerable: true, get: () => vec(points(d)[i]), set: (v) => { fill(points(d)[i], v); changed(); } }, co: { get: () => vec(points(d)[i]), set: (v) => { fill(points(d)[i], v); changed(); } }, radius: { enumerable: true, get: () => entry(d, 'radius', i, 0.01), set: (v) => { own(d, 'radius', 'FLOAT', 0.01, points(d).length); entry(d, 'radius', i, 0, Number(v)); } }, select: { get: () => { const s = d.attributes['.selection']; return s ? s.domain !== 'POINT' || Boolean(s.values[i]) : true; }, set: (v) => { if (d.attributes['.selection']?.domain !== 'POINT') d.attributes['.selection'] = { domain: 'POINT', type: 'BOOLEAN', values: points(d).map(() => 1) }; d.attributes['.selection'].values[i] = v ? 1 : 0; changed(); } } });
  const bulk = (d) => ({
    foreach_get: M('foreach_get', ['attr', 'seq'], ({ attr, seq }) => { const l = attr === 'co' ? 'position' : attr; const all = d.attributes[l]?.values ?? points(d).map(() => 0.01); all.flat().forEach((x, i) => { seq[i] = x; }); }),
    foreach_set: M('foreach_set', ['attr', 'seq'], ({ attr, seq }) => { const l = attr === 'co' ? 'position' : attr; if (l === 'radius') own(d, 'radius', 'FLOAT', 0.01, points(d).length); const all = d.attributes[l]?.values ?? []; const w = l === 'position' ? 3 : 1; all.forEach((_, i) => { all[i] = w === 1 ? Number(seq[i]) : [0, 1, 2].map((k) => Number(seq[i * 3 + k])); }); changed(); }),
  });
  const allPoints = (d) => list(points(d).map((_, i) => point(d, i)), bulk(d));
  const edit = (d, type, fn) => { const o = { type, data: d, materials: [] }; const out = fn(partOf(o)); if (out) storePart(o, out); changed(); };
  const curve = (d, c) => { const first = d.sizes.slice(0, c).reduce((a, b) => a + b, 0); return { index: c, first_point_index: first, points_length: d.sizes[c], get points() { return list(Array.from({ length: d.sizes[c] }, (_, i) => point(d, first + i))); } }; };
  const curvesSpec = {
    curves: { get: (d) => list(d.sizes.map((_, c) => curve(d, c))) }, points: { get: allPoints }, ...attributes('CURVES'),
    position_data: { get: (d) => list(points(d).map((_, i) => Object.defineProperty({}, 'vector', { get: () => vec(points(d)[i]), set: (v) => { fill(points(d)[i], v); changed(); } }))) }, curve_offset_data: { get: (d) => { let at = 0; return list([0, ...d.sizes.map((n) => (at += n))].map((value) => ({ value }))); } },
    surface: { get: (d) => wrapObject(d.surface ? getObject(ctx.doc, d.surface) : null), set: (d, v) => { const o = raw(v); if (o) d.surface = o.id; else delete d.surface; } }, surface_uv_map: { get: (d) => d.surfaceUVMap ?? '', set: (d, v) => { d.surfaceUVMap = String(v); } },
    selection_domain: { get: (d) => d.selectionDomain ?? 'POINT', set: (d, v) => { d.selectionDomain = v; } }, use_sculpt_collision: { get: (d) => Boolean(d.surfaceCollision), set: (d, v) => { d.surfaceCollision = Boolean(v); } }, surface_collision_distance: { get: (d) => d.surfaceCollisionDistance ?? 0.005, set: (d, v) => { d.surfaceCollisionDistance = Number(v); } },
    add_curves: { get: (d) => M('add_curves', ['sizes'], ({ sizes }) => { const extra = partOf({ type: 'CURVES', data: hairData(sizes.map((n) => ({ points: Array.from({ length: n }, () => [0, 0, 0]) }))), materials: [] }); edit(d, 'CURVES', (part) => (curveCount(part) ? joinParts([part, extra]) : { ...extra, attrs: new Map([...part.attrs].filter(([, a]) => !a.data.length).concat([...extra.attrs])) })); }) },
    remove_curves: { get: (d) => M('remove_curves', ['indices'], ({ indices = null }) => edit(d, 'CURVES', (part) => { const gone = new Set(indices ?? d.sizes.keys()); return rebuild(part, d.sizes.flatMap((n, c) => (gone.has(c) ? [] : [{ c, pts: Array.from({ length: n }, (_, i) => part.start[c] + i) }]))); })) },
    resize_curves: { get: (d) => M('resize_curves', ['sizes', 'indices'], ({ sizes, indices = null }) => edit(d, 'CURVES', (part) => { const want = [...d.sizes]; (indices ?? sizes.map((_, i) => i)).forEach((c, i) => { want[c] = sizes[i]; }); return rebuild(part, want.map((n, c) => ({ c, pts: Array.from({ length: n }, (_, i) => part.start[c] + Math.min(i, d.sizes[c] - 1)) }))); })) },
    set_types: { get: (d) => M('set_types', ['type', 'indices'], ({ type = 'CATMULL_ROM', indices = null }) => edit(d, 'CURVES', (part) => { if (!CURVE_TYPES.includes(type)) raise('TypeError', `enum "${type}" not found in (${CURVE_TYPES.join(', ')})`); const kept = part.attrs.get('.selection'); const on = new Uint8Array(curveCount(part)); for (const c of indices ?? on.keys()) on[c] = 1; const out = setCurveType(withSelection(part, on, 'CURVE'), type, true); if (!out) return null; const attrs = new Map(out.attrs); attrs.delete('.selection'); if (kept && domainSize(out, kept.domain) === kept.data.length) attrs.set('.selection', kept); return { ...out, attrs }; })) },
  };
  const cloudSpec = { points: { get: allPoints }, ...attributes('POINTCLOUD'), resize: { get: (d) => M('resize', ['size'], ({ size }) => { const n = points(d).length; for (const a of Object.values(d.attributes)) { const plain = a.values[0] ?? 0; while (a.values.length > size) a.values.pop(); while (a.values.length < size) a.values.push(Array.isArray(plain) ? plain.map(() => 0) : 0); } if (size !== n) changed(); }) } };

  // ─────────────── lattices and metaballs
  const latticeSpec = {
    points: { get: (d) => list(d.points.map((_, i) => Object.defineProperties({ index: i }, { co: { get: () => vec(restOf(d, i)) }, co_deform: { enumerable: true, get: () => vec(d.points[i]), set: (v) => { fill(d.points[i], v); changed(); } }, select: { get: () => Boolean(d.sel?.[i]), set: (v) => { d.sel ??= d.points.map(() => 0); d.sel[i] = v ? 1 : 0; changed(); } } }))) },
    ...Object.fromEntries(['u', 'v', 'w'].map((axis, k) => [`points_${axis}`, { get: (d) => d.res[k] }])),
  };
  const restOf = (d, i) => { if (d.rest?.[i]) return d.rest[i]; const [a, b] = [d.res[0], d.res[1]]; const at = [i % a, Math.floor(i / a) % b, Math.floor(i / a / b)]; return at.map((x, k) => (d.res[k] > 1 ? x / (d.res[k] - 1) - 0.5 : 0)); };
  const elementSpec = { type: { get: (e) => e.kind ?? 'BALL', set: (e, v) => { if (v === 'BALL') delete e.kind; else e.kind = v; } }, co: { get: (e) => vec(e.co), set: (e, v) => fill(e.co, v) }, select: { get: (e) => Boolean(e.sel), set: (e, v) => { if (v) e.sel = 1; else delete e.sel; } }, use_negative: alias('negative'), hide: { get: (e) => Boolean(e.hide), set: (e, v) => { e.hide = Boolean(v); } } };
  const metaSpec = { elements: { get: (d) => list(d.elements.map((e) => facade(e, 'MetaElement', elementSpec, { soft: true })), { new: M('new', ['type'], () => { const e = { co: [0, 0, 0], radius: 2, stiffness: 2 }; d.elements.push(e); changed(); return facade(e, 'MetaElement', elementSpec, { soft: true }); }), remove: M('remove', ['element'], ({ element }) => { d.elements = d.elements.filter((e) => e !== raw(element)); changed(); }), clear: M('clear', [], () => { d.elements = []; changed(); }) }) } };
  return { pointOf, attributesOf, attributes, specs: { CURVES: ['Curves', curvesSpec], POINTCLOUD: ['PointCloud', cloudSpec], LATTICE: ['Lattice', latticeSpec], META: ['MetaBall', metaSpec] } };
}
