// The last parity commands across the workbenches: activate an assembly; Draft add-to-construction, auto-group
// and sub-element editing (move, rotate, scale picked points of wires); inspecting the deviation under the
// pointer; an object's look; mesh facet info, a named segment inside a polygon and a full remesh to an edge length;
// the CSG tree tools (colour by shape kind, expand placements, explode a group, raise tolerances, remove with
// inputs, replace an input); a polynomial surface, border wires, a hand-picked segment and grid triangulation of
// scans; a tool shape on the robot flange and programs in the robot controller language (KRL).
// Loaded last (through parity-more.js). The geometry is in src/cad/leftover-gaps.js.
import { defineType, P, typeOf, TYPES, LINK_KINDS } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { normalizePlacement, compose, applyPoint, inverse, rotationMatrix, isIdentity, IDENTITY } from '../core/placement.js';
import { brepText, shapeFromBrepText, measureShape } from '../core/geom.js';
import { vertexPoints } from '../cad/kernel.js';
import { defineCommand, createCommand, COMMANDS, WORKBENCHES } from './registry.js';
import { addProps } from './parity-util.js';
import { inputMesh, resultMesh, meshBounds, concatMeshes, transformMesh, hexToRgb, makeMesh } from './mesh-kit.js';
import { meshResult } from './mesh.js';
import { planeFrame } from './mesh-tools.js';
import { shapePolylines, chainPolylines, planeOfPoints } from './draft-geom.js';
import { constructionLayer, CONSTRUCTION_COLOR, moveToGroup, layersOf, setActiveLayer, activeLayer, constructionMode } from './draft-more.js';
import { cloudOf } from './points.js';
import { measuredPoints } from './inspection.js';
import { triangleTree } from './inspection-geom.js';
import { materialObjectOf } from './material.js';
import { APPEARANCES } from './material-more.js';
import { robotOf, ROBOT_RESULT_HOOKS } from './robot.js';
import { matrixOfPlacement, mul } from './robot-kin.js';
import {
  raiseBrepTolerance, shapeKind, KIND_COLORS, KIND_NAMES, nearestFacet, facetInfo, remeshIsotropic, edgeStats, growPrimitiveSegment,
  fitPolynomialSurface, gridTriangulation, boundaryPolylines, facetsInPolygon, paintFacets, krlProgram,
} from '../cad/leftover-gaps.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];
const docOf = (app) => (app.hasDoc?.() === false ? null : app.doc?.() ?? null);
const resultOf = (app, n) => docOf(app)?.results.get(n) ?? null;
const labelOf = (doc, n) => doc.get(n)?.label ?? n;
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const fmt = (v, d = 4) => String(round(Number(v) || 0, d));
const isMeshResult = (r) => Boolean(r?.mesh?.triangles?.length) && !r?.error;
const hasShape = (app, n) => Boolean(resultOf(app, n)?.shape);
const meshLike = (app, n) => { const r = resultOf(app, n); return Boolean(r && !r.error && (r.mesh?.triangles?.length || r.shape)); };

// ───────────────────────── picking on objects in the 3D view (inspection, facet info, manual segments)

let picking = null; // { id, end }

/**
 * Lets the user point at objects in the 3D view: `hover(name, point)` → a line of text for the hint (null: not
 * one of ours), `pick(name, point)` on a click (return false to stop). Escape or the same command again ends it.
 * Orbiting and panning keep working (the tool takes clicks, not drags).
 */
export function startPicking(app, id, { title, hover, pick, done = null }) {
  picking?.end();
  const viewport = app.viewport;
  if (!viewport?.canvas) return null;
  const lang = app.lang?.() ?? 'en';
  const host = viewport.canvas.parentElement ?? document.body;
  const hint = document.createElement('div');
  hint.className = 'draft-tool-hint leftover-pick-hint';
  hint.dataset.pickTool = id;
  hint.innerHTML = `<b class="draft-tool-title"></b><span class="draft-tool-snap" data-pick-text></span><span class="draft-tool-buttons"><button class="small-button" data-pick-end>${lang === 'ko' ? '끝내기 (Esc)' : 'Done (Esc)'}</button></span>`;
  hint.querySelector('.draft-tool-title').textContent = lang === 'ko' ? title.ko : title.en;
  host.append(hint);
  const at = (e) => {
    const hit = viewport.pick(e.clientX, e.clientY);
    return hit?.bodyKey && hit.point ? { name: hit.bodyKey, point: Array.isArray(hit.point) ? hit.point : [hit.point.x, hit.point.y, hit.point.z] } : null;
  };
  const place = (e) => {
    const r = viewport.canvas.getBoundingClientRect(); const hr = host.getBoundingClientRect();
    hint.style.left = `${Math.max(4, Math.min(r.right - hr.left - 280, e.clientX - hr.left + 16))}px`;
    hint.style.top = `${Math.max(4, Math.min(r.bottom - hr.top - 70, e.clientY - hr.top + 16))}px`;
  };
  const show = (text) => { hint.querySelector('[data-pick-text]').textContent = text ?? ''; };
  const state = { id, end: null };
  const tool = {
    kind: `pick:${id}`,
    down: () => false,
    move: (e) => { place(e); const a = at(e); show(a ? hover(a.name, a.point) ?? '' : ''); return false; },
    click: (e) => {
      const a = at(e);
      if (!a) return true;
      const keep = pick(a.name, a.point);
      Promise.resolve(keep).then((k) => { if (k === false) end(); });
      return true;
    },
    key: (e) => { if (e.key === 'Escape') { end(); return true; } return false; },
    cancel: () => end(),
  };
  function end() {
    if (picking !== state) return;
    picking = null;
    hint.remove();
    viewport.setLines?.('leftover-pick', []);
    if (app.viewTool === tool) app.viewTool = null;
    done?.();
  }
  state.end = end;
  app.viewTool?.cancel?.();
  app.viewTool = tool;
  picking = state;
  hint.querySelector('[data-pick-end]').addEventListener('click', () => end());
  hint.style.left = '16px'; hint.style.top = '16px';
  show(T(app, '대상 위에 포인터를 올리고 누르세요.', 'Point at the object and click.'));
  return state;
}
const pickingNow = (id) => picking?.id === id;
const togglePicking = (app, id, start) => { if (pickingNow(id)) { picking.end(); return null; } return start(); };

// ───────────────────────── assembly: activate

defineCommand('asm.activate', {
  icon: 'asmActivate', ko: '어셈블리 활성화', en: 'Activate assembly', tipKo: '고른 어셈블리를 활성 어셈블리로 정합니다(부품 넣기·조인트가 여기에 들어감). 활성인 것을 다시 고르고 누르면 해제합니다.', tipEn: 'Makes the selected assembly the active one (inserted parts and joints go there). On the active one it turns it off.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).some((n) => docOf(app).get(n)?.type === 'asm.assembly'),
  checked: (app) => { const doc = docOf(app); const n = sel(app).find((x) => doc?.get(x)?.type === 'asm.assembly'); return Boolean(n) && doc.meta?.activeAssembly === n; },
  run: (app) => {
    const doc = docOf(app);
    const n = sel(app).find((x) => doc.get(x)?.type === 'asm.assembly');
    if (!n) return null;
    const on = doc.meta.activeAssembly !== n;
    doc.transact('asm.activate', () => { doc.meta.activeAssembly = on ? n : null; });
    app.renderTree?.();
    app.notify?.('info', on ? T(app, `활성 어셈블리: ${labelOf(doc, n)}`, `Active assembly: ${labelOf(doc, n)}`) : T(app, '활성 어셈블리를 해제했습니다.', 'No assembly is active now.'));
    return on ? n : null;
  },
});

// ───────────────────────── draft: add to construction, auto-group, sub-elements

defineCommand('draft.addConstruction', {
  icon: 'draftAddConstruction', ko: '보조선 그룹에 넣기', en: 'Add to construction group', tipKo: '고른 객체를 보조선 레이어(없으면 만듦)로 옮기고 보조선 색·점선으로 그립니다.', tipEn: 'Moves the selected objects into the construction layer (made when missing), drawn in its colour and dashed.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).some((n) => docOf(app).get(n)?.type !== 'draft.layer'),
  run: async (app) => {
    const doc = docOf(app);
    const names = sel(app).filter((n) => doc.get(n)?.type !== 'draft.layer');
    let layer = null;
    app.transact('draft.addConstruction', () => {
      layer = constructionLayer(doc);
      moveToGroup(doc, names, layer);
      for (const n of names) { doc.setView(n, 'LineColor', CONSTRUCTION_COLOR); doc.setView(n, 'DrawStyle', 'Dashed'); }
    });
    await app.recompute?.();
    return layer;
  },
});

/** The group or layer new objects go into (auto-group): { name, kind: 'layer' | 'group' } or null. */
export function autoGroupOf(doc) {
  if (!doc?.meta) return null;
  const l = activeLayer(doc); if (l) return { name: l, kind: 'layer' };
  const g = doc.get(doc.meta.autoGroup ?? '');
  return g && Array.isArray(g.props.Group) && g.type !== 'draft.layer' ? { name: g.name, kind: 'group' } : null;
}
/** Sets the auto-group target: a layer (it becomes the active layer), a plain group, or null for none. */
export function setAutoGroup(doc, name) {
  const o = name ? doc.get(name) : null;
  if (o?.type === 'draft.layer') { setActiveLayer(doc, o.name); doc.meta.autoGroup = null; } else if (o && Array.isArray(o.props.Group)) { setActiveLayer(doc, null); doc.meta.autoGroup = o.name; } else { setActiveLayer(doc, null); doc.meta.autoGroup = null; }
  return autoGroupOf(doc);
}
// New draft and BIM objects join the auto-group group (layers are handled by the active layer already).
for (const [id, def] of TYPES) {
  if (!(id.startsWith('draft.') || id.startsWith('arch.')) || def.autoGroupHook || def.kind === 'group' || def.group) continue;
  const prev = def.onCreate;
  def.onCreate = (obj, doc) => {
    prev?.(obj, doc);
    if (!doc?.meta?.autoGroup || constructionMode(doc) || activeLayer(doc)) return;
    const g = doc.get(doc.meta.autoGroup);
    if (!g || g.name === obj.name || !Array.isArray(g.props.Group) || g.props.Group.includes(obj.name)) return;
    g.props.Group = [...g.props.Group, obj.name];
    doc.state.set(g.name, 'touched');
  };
  def.autoGroupHook = true;
}
const groupChoices = (doc) => doc.list().filter((o) => (o.type === 'draft.layer' || o.type === 'app.group') && Array.isArray(o.props.Group));
defineCommand('draft.autoGroup', {
  icon: 'draftAutoGroup', ko: '자동 그룹', en: 'Auto-group', tipKo: '새로 그리는 드래프트·BIM 객체가 저절로 들어갈 레이어나 그룹을 고릅니다(없음으로 끕니다).', tipEn: 'Picks the layer or group new Draft and BIM objects go into by themselves ((none) turns it off).',
  enabled: (app) => Boolean(docOf(app)),
  checked: (app) => Boolean(autoGroupOf(docOf(app))),
  run: async (app) => {
    const doc = docOf(app);
    const now = autoGroupOf(doc);
    const options = [{ value: '', ko: '(없음)', en: '(none)' }, ...groupChoices(doc).map((o) => ({ value: o.name, ko: `${o.label} (${o.type === 'draft.layer' ? '레이어' : '그룹'})`, en: `${o.label} (${o.type === 'draft.layer' ? 'layer' : 'group'})` }))];
    const v = await app.form({ ko: '자동 그룹', en: 'Auto-group', icon: 'draftAutoGroup', fields: [{ key: 'target', kind: 'enum', ko: '새 객체가 들어갈 곳', en: 'New objects go into', value: now?.name ?? '', options }] });
    if (!v) return null;
    let out = null;
    doc.transact('draft.autoGroup', () => { out = setAutoGroup(doc, v.target || null); });
    app.notify?.('info', out ? T(app, `새 객체는 ${labelOf(doc, out.name)} 에 들어갑니다.`, `New objects go into ${labelOf(doc, out.name)}.`) : T(app, '자동 그룹을 껐습니다.', 'Auto-group is off.'));
    return out;
  },
});

// Sub-elements: with the highlight on, Move / Rotate / Scale act on the picked points (and edges' ends) of wires.
const SUB = { on: false, objects: [] };
export const subelementMode = () => SUB.on;
const POINT_TYPES = new Set(['draft.wire', 'draft.bspline', 'draft.bezcurve']);

/** The points of wires a selection of Vertex / Edge sub-elements stands for: Map(name → Set(point index)). */
export function subPointTargets(doc, selection) {
  const out = new Map();
  for (const s of selection) {
    const o = doc.get(s.obj);
    const m = /^(Vertex|Edge)(\d+)$/.exec(s.sub ?? '');
    if (!o || !m || !POINT_TYPES.has(o.type) || !Array.isArray(o.props.Points)) continue;
    const shape = doc.results.get(s.obj)?.shape; if (!shape) continue;
    const pl = normalizePlacement(o.props.Placement ?? IDENTITY);
    const world = o.props.Points.map((p) => applyPoint(pl, p));
    let ends = [];
    if (m[1] === 'Vertex') { const p = vertexPoints(shape)[Number(m[2]) - 1]; if (p) ends = [p]; } else {
      const e = subElement(shape, s.sub);
      if (e) { const a = e.startPoint; const b = e.endPoint; ends = [[a.x, a.y, a.z], [b.x, b.y, b.z]]; }
    }
    for (const p of ends) {
      let best = -1; let bd = Infinity;
      world.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (d < bd) { bd = d; best = i; } });
      if (best >= 0 && bd < 1e-6 + 1e-6 * Math.hypot(...p)) { if (!out.has(s.obj)) out.set(s.obj, new Set()); out.get(s.obj).add(best); }
    }
  }
  return out;
}
/** Moves the targeted points by `fn(world point) → world point`; returns how many moved. */
export function transformSubPoints(doc, targets, fn) {
  let n = 0;
  for (const [name, idx] of targets) {
    const o = doc.get(name); const pl = normalizePlacement(o.props.Placement ?? IDENTITY); const inv = inverse(pl);
    doc.setProp(name, 'Points', o.props.Points.map((p, i) => { if (!idx.has(i)) return p; n++; return applyPoint(inv, fn(applyPoint(pl, p))); }));
  }
  return n;
}
const allSubs = (doc, names) => names.flatMap((n) => {
  const shape = doc.results.get(n)?.shape; if (!shape) return [];
  let nv = 0; let ne = 0; try { nv = vertexPoints(shape).length; ne = shape.edges.length; } catch { /* no topology */ }
  return [...Array.from({ length: nv }, (_, i) => ({ obj: n, sub: `Vertex${i + 1}` })), ...Array.from({ length: ne }, (_, i) => ({ obj: n, sub: `Edge${i + 1}` }))];
});
defineCommand('draft.subelementHighlight', {
  icon: 'draftSubelementHighlight', ko: '하위 요소 강조', en: 'Highlight sub-elements', tipKo: '고른 객체의 꼭짓점·모서리를 강조해 고를 수 있게 합니다. 켜 둔 동안 이동·회전·크기는 고른 꼭짓점·모서리의 점만 움직입니다.', tipEn: 'Highlights the vertices and edges of the selected objects to pick from. While on, Move, Rotate and Scale act on the picked vertices and edges only.',
  enabled: (app) => Boolean(docOf(app)) && (SUB.on || sel(app).some((n) => hasShape(app, n))),
  checked: () => SUB.on,
  run: (app) => {
    const doc = docOf(app);
    if (SUB.on) {
      SUB.on = false;
      const back = SUB.objects.filter((n) => doc.get(n)); SUB.objects = [];
      app.select?.(back.map((obj) => ({ obj })));
      return false;
    }
    const names = [...new Set(sel(app))].filter((n) => hasShape(app, n));
    SUB.on = true; SUB.objects = names;
    app.select?.(allSubs(doc, names));
    app.notify?.('info', T(app, '꼭짓점·모서리를 Ctrl 로 골라 이동·회전·크기를 누르세요. 다시 누르면 끝납니다.', 'Ctrl-pick vertices and edges, then Move, Rotate or Scale. Press again to finish.'));
    return true;
  },
});
async function subEdit(app, kind, prevRun) {
  const doc = docOf(app);
  const targets = SUB.on ? subPointTargets(doc, app.selection?.() ?? []) : new Map();
  if (!targets.size) return prevRun(app);
  const fields = kind === 'move' ? [{ key: 'vector', kind: 'vector', ko: '이동 벡터', en: 'Vector', value: [10, 0, 0] }]
    : kind === 'rotate' ? [{ key: 'center', kind: 'vector', ko: '중심', en: 'Center', value: [0, 0, 0] }, { key: 'axis', kind: 'vector', ko: '축', en: 'Axis', value: [0, 0, 1] }, { key: 'angle', kind: 'angle', ko: '각도', en: 'Angle', value: 90 }]
      : [{ key: 'factor', kind: 'float', ko: '배율', en: 'Factor', value: 2 }, { key: 'center', kind: 'vector', ko: '중심', en: 'Center', value: [0, 0, 0] }];
  const count = [...targets.values()].reduce((s, x) => s + x.size, 0);
  const title = { move: ['점 이동', 'Move points'], rotate: ['점 회전', 'Rotate points'], scale: ['점 크기 조절', 'Scale points'] }[kind];
  const v = await app.form({ ko: `${title[0]} (${count}개)`, en: `${title[1]} (${count})`, icon: { move: 'draftMove', rotate: 'draftRotate', scale: 'draftScale' }[kind], fields });
  if (!v) return null;
  let fn;
  if (kind === 'move') fn = (p) => [p[0] + v.vector[0], p[1] + v.vector[1], p[2] + v.vector[2]];
  else if (kind === 'rotate') { const r = rotationMatrix(v.axis, v.angle); const c = v.center; fn = (p) => { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; return [c[0] + r[0] * d[0] + r[1] * d[1] + r[2] * d[2], c[1] + r[3] * d[0] + r[4] * d[1] + r[5] * d[2], c[2] + r[6] * d[0] + r[7] * d[1] + r[8] * d[2]]; }; } else { const k = Number(v.factor); const c = v.center; fn = (p) => [c[0] + k * (p[0] - c[0]), c[1] + k * (p[1] - c[1]), c[2] + k * (p[2] - c[2])]; }
  let moved = 0;
  app.transact(`draft.${kind}`, () => { moved = transformSubPoints(doc, targets, fn); });
  await app.recompute?.();
  return moved;
}
for (const kind of ['move', 'rotate', 'scale']) {
  const c = COMMANDS.get(`draft.${kind}`);
  if (!c || c.subelementWrapped) continue;
  const prevRun = c.run;
  c.run = (app) => subEdit(app, kind, prevRun);
  c.subelementWrapped = true;
}

// ───────────────────────── inspection: the deviation under the pointer

const treeCache = new WeakMap();
/**
 * The deviation of an analysis at a point on it: on a measured mesh the facet's corner values blended by where the
 * point lies; on a cloud the nearest measured point's. Returns { value, point, index, within } or null.
 */
export function deviationAt(doc, name, point) {
  // A hit on the measured mesh itself (drawn at the same place) reads the analysis that measures it.
  if (doc.get(name)?.type !== 'ins.deviation') { const by = doc.ofType('ins.deviation').find((d) => d.props.Source === name && doc.results.get(d.name)?.deviations); if (by) name = by.name; }
  const o = doc.get(name); const r = doc.results.get(name);
  if (o?.type !== 'ins.deviation' || !r?.deviations) return null;
  const src = doc.results.get(o.props.Source);
  let cache = treeCache.get(r);
  if (!cache) { const m = measuredPoints(src); cache = { points: m.points, triangles: m.triangles, tree: m.triangles ? triangleTree({ vertices: m.points, triangles: m.triangles }) : null }; treeCache.set(r, cache); }
  const d = r.deviations; const Pt = cache.points;
  const tol = Number(o.props.Tolerance) || 0;
  const vt = (i) => [Pt[3 * i], Pt[3 * i + 1], Pt[3 * i + 2]];
  if (cache.tree) {
    const hit = cache.tree.nearest(point);
    const ids = [0, 1, 2].map((k) => cache.triangles[3 * hit.triangle + k]);
    const [a, b, c] = ids.map(vt); const q = hit.point;
    // Barycentric weights of q in (a, b, c).
    const v0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const v1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const v2 = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
    const dd = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const d00 = dd(v0, v0); const d01 = dd(v0, v1); const d11 = dd(v1, v1); const d20 = dd(v2, v0); const d21 = dd(v2, v1);
    const den = d00 * d11 - d01 * d01;
    let w1 = den > 1e-30 ? (d11 * d20 - d01 * d21) / den : 1 / 3; let w2 = den > 1e-30 ? (d00 * d21 - d01 * d20) / den : 1 / 3;
    w1 = Math.max(0, Math.min(1, w1)); w2 = Math.max(0, Math.min(1 - w1, w2));
    const w0 = 1 - w1 - w2;
    const value = w0 * d[ids[0]] + w1 * d[ids[1]] + w2 * d[ids[2]];
    const nearest = [w0, w1, w2].indexOf(Math.max(w0, w1, w2));
    return { value, point: q, index: ids[nearest], within: Math.abs(value) <= tol };
  }
  let best = -1; let bd = Infinity;
  for (let i = 0; i < d.length; i++) { const x = Pt[3 * i] - point[0]; const y = Pt[3 * i + 1] - point[1]; const z = Pt[3 * i + 2] - point[2]; const e = x * x + y * y + z * z; if (e < bd) { bd = e; best = i; } }
  return best < 0 ? null : { value: d[best], point: vt(best), index: best, within: Math.abs(d[best]) <= tol };
}
const signed = (v) => `${v >= 0 ? '+' : ''}${fmt(v)}`;
defineCommand('ins.inspectElement', {
  icon: 'insInspectElement', ko: '점 편차 보기', en: 'Inspect element', tipKo: '편차 분석 위에 포인터를 올리면 그 자리의 편차를 보여 주고, 누르면 보고서에 적고 표시합니다(Esc 로 끝).', tipEn: 'Shows the deviation under the pointer on a deviation analysis; a click writes it to the report and marks it (Esc ends).',
  enabled: (app) => Boolean(docOf(app)) && (pickingNow('ins') || docOf(app).ofType('ins.deviation').some((o) => resultOf(app, o.name)?.deviations)),
  checked: () => pickingNow('ins'),
  run: (app) => togglePicking(app, 'ins', () => {
    const doc = docOf(app); const marks = [];
    return startPicking(app, 'ins', {
      title: { ko: '점 편차 보기', en: 'Inspect element' },
      hover: (name, p) => { const v = deviationAt(doc, name, p); return v ? `${labelOf(doc, name)}: ${signed(v.value)} mm${v.within ? ' ✔' : ' ✖'}` : null; },
      pick: (name, p) => {
        const v = deviationAt(doc, name, p);
        if (!v) return true;
        app.report?.(T(app, `${labelOf(doc, name)} · 점 #${v.index} (${v.point.map((x) => fmt(x, 3)).join(', ')}): 편차 ${signed(v.value)} mm${v.within ? ' (공차 안)' : ' (공차 밖)'}`, `${labelOf(doc, name)} · point #${v.index} (${v.point.map((x) => fmt(x, 3)).join(', ')}): deviation ${signed(v.value)} mm${v.within ? ' (within tolerance)' : ' (out of tolerance)'}`), 'log');
        marks.push(...v.point);
        app.viewport?.setLines?.('leftover-pick', [{ points: [...marks], color: '#ffd43b', size: 11 }]);
        return true;
      },
    });
  }),
});

// ───────────────────────── material: inspect appearance

/** What an object looks like: its own colours and transparency, its material's look and the nearest preset. */
export function appearanceOf(doc, name) {
  const o = doc.get(name); if (!o) return null;
  const m = o.type === 'mat.material' ? o : materialObjectOf(doc, name);
  const v = o.view ?? {};
  const color = o.type === 'mat.material' ? o.props.Color : v.ShapeColor ?? m?.props.Color ?? null;
  const look = { color, lineColor: v.LineColor ?? null, pointColor: v.PointColor ?? null, transparency: Number(o.type === 'mat.material' ? o.props.Transparency : v.Transparency ?? m?.props.Transparency ?? 0) || 0, lineWidth: v.LineWidth ?? null, displayMode: v.DisplayMode ?? null, material: m ? { name: m.name, label: m.props.MaterialName ?? m.label, color: m.props.Color ?? null, metallic: Number(m.props.Metallic) || 0, roughness: Number(m.props.Roughness ?? 50) || 0, transparency: Number(m.props.Transparency) || 0 } : null };
  // The preset whose colour (and finish, when a material says it) is nearest.
  const c = hexToRgb(look.material?.color ?? color ?? '#cccccc');
  let best = null; let bd = Infinity;
  for (const [key, [hex, metal, rough, transp]] of Object.entries(APPEARANCES)) {
    const q = hexToRgb(hex);
    let d = Math.hypot(c[0] - q[0], c[1] - q[1], c[2] - q[2]);
    if (look.material) d += (Math.abs(metal - look.material.metallic) + Math.abs(rough - look.material.roughness)) / 400;
    d += Math.abs(transp - look.transparency) / 200;
    if (d < bd) { bd = d; best = key; }
  }
  look.preset = best; look.presetDistance = bd;
  return look;
}
defineCommand('mat.inspectAppearance', {
  icon: 'matInspectAppearance', ko: '외관 살펴보기', en: 'Inspect appearance', tipKo: '고른 객체의 색·선 색·투명도와 재료의 금속감·거칠기, 가장 가까운 외관 이름을 보여 줍니다.', tipEn: 'Shows the selected object\'s colours and transparency, its material\'s metallic and roughness values and the nearest look.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).length === 1,
  run: async (app) => {
    const doc = docOf(app); const n = sel(app)[0];
    const a = appearanceOf(doc, n);
    if (!a) return null;
    const none = T(app, '(없음)', '(none)');
    const rows = [
      [T(app, '모양 색', 'Shape colour'), a.color ?? none], [T(app, '선 색', 'Line colour'), a.lineColor ?? none], [T(app, '점 색', 'Point colour'), a.pointColor ?? none],
      [T(app, '투명도', 'Transparency'), `${a.transparency}%`], [T(app, '선 굵기', 'Line width'), a.lineWidth ?? none],
      [T(app, '재료', 'Material'), a.material?.label ?? none],
      ...(a.material ? [[T(app, '재료 색', 'Material colour'), a.material.color ?? none], [T(app, '금속감', 'Metallic'), `${a.material.metallic}%`], [T(app, '거칠기', 'Roughness'), `${a.material.roughness}%`], [T(app, '재료 투명도', 'Material transparency'), `${a.material.transparency}%`]] : []),
      [T(app, '가장 가까운 외관', 'Nearest look'), a.preset],
    ];
    for (const [k, v] of rows) app.report?.(`${labelOf(doc, n)} · ${k}: ${v}`, 'log');
    await app.form({ ko: `외관: ${labelOf(doc, n)}`, en: `Appearance: ${labelOf(doc, n)}`, icon: 'matInspectAppearance', noCancel: true, fields: rows.map(([k, v], i) => ({ key: `r${i}`, kind: 'note', ko: `${k}: ${v}`, en: `${k}: ${v}` })) });
    return a;
  },
});

// ───────────────────────── mesh: facet info, polygon segment, remesh

const meshType = (id, def) => defineType(id, {
  wb: 'mesh', kind: 'mesh', placement: false,
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  ...def,
});
const meshSource = () => P('Source', 'link', null, L('원본', 'Source', 'Mesh'));

/** The longest closed outline of an object (draft wire, sketch) in world points. */
function outlineOf(ctx, name) {
  const r = ctx.result(name);
  const lines = r.shape ? shapePolylines(r.shape) : (r.lines ?? []).map((l) => l.points);
  const length = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]) : 0), 0);
  const best = chainPolylines(lines.filter((l) => l?.length >= 2)).sort((a, b) => length(b) - length(a))[0];
  if (!best || best.length < 3) throw codeError('badValue', 'the polygon needs three points');
  return best;
}

meshType('mesh.polySegment', {
  icon: 'meshPolySegment', ko: '다각형으로 구간 만들기', en: 'Segment by polygon', base: 'Segment',
  props: [
    meshSource(),
    P('Polygon', 'link', null, L('다각형 (닫힌 와이어)', 'Polygon (closed wire)', 'Segmentation')),
    P('SegmentName', 'string', 'Segment', L('구간 이름', 'Segment name', 'Segmentation')),
    P('SegmentColor', 'color', '#f76707', L('구간 색', 'Segment colour', 'Segmentation')),
    P('Output', 'enum', 'Painted', L('결과', 'Output', 'Segmentation', { options: ['Painted', 'SegmentOnly'], optionLabels: { Painted: { ko: '전체 메시에 구간 칠하기', en: 'Whole mesh, segment painted' }, SegmentOnly: { ko: '구간만', en: 'The segment only' } } })),
  ],
  children: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  hides: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  build: (o, ctx) => {
    if (!o.props.Polygon) throw codeError('missingInput', 'Polygon');
    const mesh = inputMesh(ctx, o.props.Source);
    const outline = outlineOf(ctx, o.props.Polygon);
    const pl = planeOfPoints(outline);
    const facets = facetsInPolygon(mesh, outline, planeFrame(pl.origin, pl.normal));
    if (!facets.length) throw codeError('mesh.empty');
    const inside = new Uint8Array(mesh.triangles.length / 3); for (const t of facets) inside[t] = 1;
    const seg = hexToRgb(o.props.SegmentColor); const rest = [0.75, 0.76, 0.8];
    const out = o.props.Output === 'SegmentOnly'
      ? paintFacets({ vertices: mesh.vertices, triangles: Uint32Array.from(facets.flatMap((t) => [mesh.triangles[3 * t], mesh.triangles[3 * t + 1], mesh.triangles[3 * t + 2]])) }, () => seg)
      : paintFacets(mesh, (t) => (inside[t] ? seg : rest));
    return meshResult(out, { segments: [{ name: o.props.SegmentName, facets }], info: { segment: o.props.SegmentName, facets: facets.length, of: mesh.triangles.length / 3 } });
  },
});
createCommand('mesh.polySegment', 'mesh.polySegment', {
  icon: 'meshPolySegment', tipKo: '메시와 닫힌 와이어를 고르면, 와이어 안쪽 면으로 이름 붙은 구간을 만들어 색칠합니다.', tipEn: 'Makes a named, coloured segment of the facets a closed wire encloses (pick the mesh, then the wire).',
  needs: (app) => sel(app).length >= 2 && meshLike(app, sel(app)[0]),
  from: (app) => { const [s, poly] = sel(app); return { Source: s, Polygon: poly }; },
});

meshType('mesh.remesh', {
  icon: 'meshRemesh', ko: '다시 메시 만들기', en: 'Remesh', base: 'Remesh',
  props: [
    meshSource(),
    P('TargetLength', 'length', 0, L('목표 모서리 길이 (0 = 지금 평균)', 'Target edge length (0 = current mean)', 'Refine', { min: 0 })),
    P('Iterations', 'int', 5, L('반복', 'Iterations', 'Refine', { min: 1, max: 30 })),
    P('FeatureAngle', 'angle', 40, L('날카로운 모서리 각도', 'Sharp edge angle', 'Refine', { min: 1, max: 180 })),
    P('Project', 'bool', true, L('원래 면 위로 되돌리기', 'Project back onto the input', 'Refine')),
  ],
  build: (o, ctx) => {
    const m = inputMesh(ctx, o.props.Source);
    const target = o.props.TargetLength > 0 ? o.props.TargetLength : 0;
    // Guard against a target so small the mesh would explode.
    const area = (() => { let s = 0; const V = m.vertices; const Tr = m.triangles; for (let i = 0; i < Tr.length; i += 3) { const a = 3 * Tr[i]; const b = 3 * Tr[i + 1]; const c = 3 * Tr[i + 2]; const u = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]]; const v = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]]; s += 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); } return s; })();
    if (target > 0 && area / (target * target * 0.433) > 400000) throw codeError('badValue', `target ${target} makes more than 400000 facets`);
    let out;
    try { out = remeshIsotropic(m, { target, iterations: o.props.Iterations, featureAngle: o.props.FeatureAngle, project: o.props.Project }); } catch (error) { throw codeError('badValue', error.message); }
    return meshResult(out.mesh, { info: { target: round(out.info.target), facetsBefore: out.info.facetsBefore, facets: out.info.facets, meanEdge: round(out.info.mean), minEdge: round(out.info.min), maxEdge: round(out.info.max) } });
  },
});
createCommand('mesh.remesh', 'mesh.remesh', {
  icon: 'meshRemesh', tipKo: '메시(또는 모양)를 고른 모서리 길이의 고른 삼각형으로 처음부터 다시 만듭니다. 날카로운 모서리와 열린 가장자리는 지킵니다.', tipEn: 'Rebuilds a mesh (or shape) from scratch with even triangles of the chosen edge length, keeping sharp edges and open borders.',
  needs: (app) => sel(app).some((n) => meshLike(app, n)),
  from: (app) => { const s = sel(app).find((n) => meshLike(app, n)); const r = resultOf(app, s); const m = resultMesh(r); return { Source: s, TargetLength: round(m ? Math.max(meshBounds(m).diagonal / 25, 1e-3) : 1, 3) }; },
  hide: (p) => [p.Source],
});

const facetCache = new WeakMap();
const meshOfResult = (r) => { let m = facetCache.get(r); if (!m) { m = resultMesh(r); facetCache.set(r, m); } return m; };
/** The facet of an object's mesh under a point: facetInfo + the object name. */
export function facetAt(doc, name, point) {
  const r = doc.results.get(name);
  if (!isMeshResult(r)) return null;
  const m = meshOfResult(r);
  const hit = nearestFacet(m, point);
  return hit ? { ...facetInfo(m, hit.facet), name, distance: hit.distance } : null;
}
defineCommand('mesh.facetInfo', {
  icon: 'meshFacetInfo', ko: '면 정보', en: 'Facet info', tipKo: '메시 위의 면(삼각형)을 누르면 번호·세 꼭짓점·법선·넓이·이웃 면을 보고서에 적습니다(Esc 로 끝).', tipEn: 'Click a facet of a mesh to write its index, corners, normal, area and neighbours to the report (Esc ends).',
  enabled: (app) => Boolean(docOf(app)) && (pickingNow('facet') || docOf(app).list().some((o) => isMeshResult(resultOf(app, o.name)))),
  checked: () => pickingNow('facet'),
  run: (app) => togglePicking(app, 'facet', () => {
    const doc = docOf(app);
    return startPicking(app, 'facet', {
      title: { ko: '면 정보', en: 'Facet info' },
      hover: (name, p) => { const f = facetAt(doc, name, p); return f ? `${labelOf(doc, name)} · ${T(app, '면', 'facet')} #${f.index}` : null; },
      pick: (name, p) => {
        const f = facetAt(doc, name, p);
        if (!f) return true;
        const pts = f.points.map((q) => `#${q.index} (${q.point.map((x) => fmt(x, 3)).join(', ')})`).join(' · ');
        app.report?.(T(app, `${labelOf(doc, name)} · 면 #${f.index}: 꼭짓점 ${pts}`, `${labelOf(doc, name)} · facet #${f.index}: points ${pts}`), 'log');
        app.report?.(T(app, `  법선 (${f.normal.map((x) => fmt(x)).join(', ')}) · 넓이 ${fmt(f.area)} mm² · 이웃 면 ${f.neighbours.join(', ') || '없음'}`, `  normal (${f.normal.map((x) => fmt(x)).join(', ')}) · area ${fmt(f.area)} mm² · neighbours ${f.neighbours.join(', ') || 'none'}`), 'log');
        const P3 = f.points.map((q) => q.point);
        app.viewport?.setLines?.('leftover-pick', [{ segments: [...P3[0], ...P3[1], ...P3[1], ...P3[2], ...P3[2], ...P3[0]], color: '#ffd43b', width: 3, fit: false }, { points: P3.flat(), color: '#ffd43b', size: 9 }]);
        app.lastFacet = f;
        return true;
      },
    });
  }),
});

// ───────────────────────── CSG tree tools

/** Colours shapes by what they are (invalid red, solid green, several solids teal, open shell yellow, faces blue, wires violet). */
export function colorCodeShapes(doc, R, names) {
  const out = {};
  for (const n of names) {
    const r = doc.results.get(n);
    if (!r?.shape && !r?.error) continue;
    const kind = r.shape ? shapeKind(R, r.shape) : 'invalid';
    doc.setView(n, 'ShapeColor', KIND_COLORS[kind]);
    if (kind === 'wire' || kind === 'vertex') doc.setView(n, 'LineColor', KIND_COLORS[kind]);
    out[n] = kind;
  }
  return out;
}
defineCommand('scad.colorCodeShape', {
  icon: 'scadColorCode', ko: '모양 종류로 색칠', en: 'Colour shapes by kind', tipKo: '고른(없으면 모든) 모양을 종류대로 칠합니다: 잘못된 모양 빨강, 솔리드 초록, 솔리드 여럿 청록, 열린 셸 노랑, 면 파랑, 선 보라.', tipEn: 'Colours the selected (or all) shapes by kind: invalid red, solid green, several solids teal, open shell yellow, faces blue, wires violet.',
  enabled: (app) => Boolean(docOf(app)),
  run: async (app) => {
    const doc = docOf(app);
    const names = (sel(app).length ? sel(app) : doc.list().map((o) => o.name)).filter((n) => doc.results.get(n)?.shape || doc.results.get(n)?.error);
    let out = {};
    app.transact('scad.colorCodeShape', () => { out = colorCodeShapes(doc, app.R(), names); });
    app.syncScene?.();
    const counts = {};
    for (const k of Object.values(out)) counts[k] = (counts[k] ?? 0) + 1;
    app.report?.(Object.entries(counts).map(([k, c]) => `${T(app, KIND_NAMES[k].ko, KIND_NAMES[k].en)} ${c}`).join(' · ') || T(app, '칠할 모양이 없습니다.', 'No shapes to colour.'), 'log');
    return out;
  },
});

const CONTAINERS = new Set(['app.linkGroup']);
/**
 * Pushes the placements of the containers (link groups) in a CSG tree down to its leaves: every leaf takes the
 * placements above it, the containers end at the identity. The shapes stay where they are. An object used outside
 * the tree is refused (it would move there too). Returns the names whose placement changed.
 */
export function expandPlacements(doc, root) {
  const inTree = new Set();
  const collect = (n) => { if (inTree.has(n) || !doc.get(n)) return; inTree.add(n); for (const c of doc.childrenOf(doc.get(n))) collect(c); };
  collect(root);
  const changes = new Map();
  const walk = (name, acc) => {
    const o = doc.get(name); if (!o) return;
    const def = typeOf(o.type);
    const hasPl = def?.placement !== false && def?.propMap?.has('Placement');
    const moving = !isIdentity(acc);
    if (moving && name !== root && doc.inList(name).some((u) => !inTree.has(u) && typeOf(doc.get(u)?.type)?.kind !== 'group')) throw codeError('badValue', `${o.label} is used outside the tree`);
    if (CONTAINERS.has(o.type)) {
      const own = compose(acc, normalizePlacement(o.props.Placement ?? IDENTITY));
      if (!isIdentity(normalizePlacement(o.props.Placement ?? IDENTITY))) changes.set(name, normalizePlacement(IDENTITY));
      for (const c of doc.childrenOf(o)) walk(c, own);
      return;
    }
    if (hasPl) { if (moving) changes.set(name, normalizePlacement(compose(acc, normalizePlacement(o.props.Placement ?? IDENTITY)))); return; }
    for (const c of doc.childrenOf(o)) walk(c, acc);
  };
  walk(root, normalizePlacement(IDENTITY));
  for (const [n, pl] of changes) doc.setProp(n, 'Placement', pl);
  return [...changes.keys()];
}
defineCommand('scad.expandPlacements', {
  icon: 'scadExpandPlacements', ko: '배치 펼치기', en: 'Expand placements', tipKo: '고른 CSG 트리에서 묶음(링크 그룹)의 배치를 맨 아래 모양들로 내려 보내고 묶음은 원점에 둡니다. 모양은 제자리에 있습니다.', tipEn: 'Pushes the placements of the groups (link groups) in the selected CSG tree down to its leaf shapes, leaving the groups at the origin; the shapes stay put.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).length >= 1,
  run: async (app) => {
    const doc = docOf(app); let changed = [];
    try { app.transact('scad.expandPlacements', () => { for (const n of sel(app)) changed.push(...expandPlacements(doc, n)); }); } catch (error) { app.notify?.('error', error.detail || error.message); return null; }
    changed = [...new Set(changed)];
    await app.recompute?.();
    app.notify?.('info', changed.length ? T(app, `배치 ${changed.length}개를 바꿨습니다.`, `${changed.length} placements changed.`) : T(app, '펼칠 배치가 없습니다.', 'There are no placements to expand.'));
    return changed;
  },
});

const EXPLODABLE = new Set(['part.fuse', 'part.compound', 'app.group', 'app.linkGroup']);
const PALETTE = ['#e8590c', '#1c7ed6', '#37b24d', '#f59f00', '#ae3ec9', '#0ca678', '#d6336c', '#4263eb'];
/**
 * Dissolves a union, compound or group into its members: they take its place in its parents' lists (a single link
 * takes a single member only), are shown and get a colour each; the union itself is removed. Returns the members.
 */
export function explodeGroup(doc, name) {
  const o = doc.get(name);
  if (!o || !EXPLODABLE.has(o.type)) throw codeError('badValue', `${o?.label ?? name} is not a union, compound or group`);
  const kids = doc.childrenOf(o);
  if (!kids.length) throw codeError('badValue', `${o.label} is empty`);
  if (o.type === 'app.linkGroup' && !isIdentity(normalizePlacement(o.props.Placement ?? IDENTITY))) expandPlacements(doc, name);
  for (const pn of doc.inList(name)) {
    const p = doc.get(pn); const def = typeOf(p.type);
    for (const prop of def?.props ?? []) {
      const v = p.props[prop.key];
      if (prop.kind === 'linkList' && Array.isArray(v) && v.includes(name)) doc.setProp(pn, prop.key, v.flatMap((x) => (x === name ? kids.filter((k) => !v.includes(k)) : [x])));
      else if (prop.kind === 'link' && v === name) { if (kids.length !== 1) throw codeError('badValue', `${p.label} takes one input`); doc.setProp(pn, prop.key, kids[0]); }
    }
  }
  doc.removeObjects([name]);
  kids.forEach((k, i) => { doc.setView(k, 'Visibility', true); doc.setView(k, 'ShapeColor', PALETTE[i % PALETTE.length]); });
  return kids;
}
defineCommand('scad.explodeGroup', {
  icon: 'scadExplodeGroup', ko: '그룹 풀기', en: 'Explode group', tipKo: '고른 합치기·묶음·그룹을 없애고 그 안의 모양들을 보이게 하여 색을 하나씩 입힙니다.', tipEn: 'Removes the selected union, compound or group, showing its members, each in its own colour.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).some((n) => EXPLODABLE.has(docOf(app).get(n)?.type)),
  run: async (app) => {
    const doc = docOf(app); const out = [];
    try { app.transact('scad.explodeGroup', () => { for (const n of sel(app).filter((x) => EXPLODABLE.has(doc.get(x)?.type))) if (doc.get(n)) out.push(...explodeGroup(doc, n)); }); } catch (error) { app.notify?.('error', error.detail || error.message); return null; }
    await app.recompute?.();
    app.select?.(out.map((obj) => ({ obj })));
    return out;
  },
});

defineType('scad.increaseTolerance', {
  wb: 'scad', icon: 'scadIncreaseTolerance', ko: '공차 늘리기', en: 'Increase tolerance', base: 'Tolerance', placement: false,
  tipKo: '모양의 꼭짓점·모서리·면 공차를 키워, 틈이 조금 있는 모양끼리의 불리언이 되게 합니다.', tipEn: 'Raises a shape\'s vertex, edge and face tolerances so booleans between shapes with small gaps succeed.',
  props: [
    P('Base', 'link', null, L('원본', 'Base', 'Tolerance')),
    P('Vertex', 'length', 0.001, L('꼭짓점 공차', 'Vertex tolerance', 'Tolerance', { min: 0 })),
    P('Edge', 'length', 0.001, L('모서리 공차', 'Edge tolerance', 'Tolerance', { min: 0 })),
    P('Face', 'length', 0.0001, L('면 공차', 'Face tolerance', 'Tolerance', { min: 0 })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    if (!o.props.Base) throw codeError('missingInput', 'Base');
    const shape = ctx.shape(o.props.Base);
    const out = raiseBrepTolerance(brepText(ctx.R, shape), { vertex: o.props.Vertex, edge: o.props.Edge, face: o.props.Face });
    const s = shapeFromBrepText(ctx.R, out.text);
    const m = measureShape(ctx.R, s);
    return { shape: s, info: { vertexTolerance: out.max.vertex, edgeTolerance: out.max.edge, faceTolerance: out.max.face, raised: out.changed, volume: m.volume } };
  },
});
createCommand('scad.increaseTolerance', 'scad.increaseTolerance', {
  icon: 'scadIncreaseTolerance', needs: (app) => sel(app).some((n) => hasShape(app, n)),
  from: (app) => ({ Base: sel(app).find((n) => hasShape(app, n)) }), hide: (p) => [p.Base],
});

/** The objects to remove with `roots`: their inputs (all the way down) that nothing else uses. Groups and layers do not count as users. */
export function subtreeOf(doc, roots) {
  const set = new Set(roots.filter((n) => doc.get(n)));
  const all = new Set(set);
  const down = [...set];
  while (down.length) { const n = down.pop(); for (const d of doc.dependencies(doc.get(n))) if (!all.has(d)) { all.add(d); down.push(d); } }
  const blocks = (u) => { const t = typeOf(doc.get(u)?.type); return !(t?.kind === 'group' && !['app.linkGroup'].includes(doc.get(u)?.type)); };
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of [...all]) {
      if (set.has(n)) continue;
      if (doc.inList(n).some((u) => !all.has(u) && blocks(u))) { all.delete(n); changed = true; }
    }
  }
  return [...all];
}
defineCommand('scad.removeSubtree', {
  icon: 'scadRemoveSubtree', ko: '입력과 함께 지우기', en: 'Remove with inputs', tipKo: '고른 객체와, 다른 곳에 쓰이지 않는 그 입력(아래쪽 전부)을 함께 지웁니다.', tipEn: 'Deletes the selected objects together with their inputs (all the way down) that nothing else uses.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).length >= 1,
  run: async (app) => {
    const doc = docOf(app);
    const names = subtreeOf(doc, sel(app));
    if (!names.length) return [];
    app.transact('scad.removeSubtree', () => doc.removeObjects(names));
    app.select?.([]);
    await app.recompute?.();
    app.notify?.('info', T(app, `객체 ${names.length}개를 지웠습니다.`, `${names.length} objects deleted.`));
    return names;
  },
});

/** In `parent`, every link to `old` goes to `replacement` instead; returns the properties changed. */
export function replaceInput(doc, parent, old, replacement) {
  const p = doc.get(parent);
  if (!p || !doc.get(old) || !doc.get(replacement)) throw codeError('missingInput');
  // The replacement may not (even indirectly) use the parent.
  const seen = new Set(); const down = [replacement];
  while (down.length) { const n = down.pop(); if (n === parent) throw codeError('badValue', `${doc.get(replacement).label} uses ${p.label}`); if (seen.has(n)) continue; seen.add(n); down.push(...doc.dependencies(doc.get(n))); }
  const changed = [];
  for (const prop of typeOf(p.type)?.props ?? []) {
    if (!LINK_KINDS.has(prop.kind)) continue;
    const v = p.props[prop.key];
    let next = v;
    if (prop.kind === 'link' && v === old) next = replacement;
    else if (prop.kind === 'linkList' && Array.isArray(v) && v.includes(old)) next = v.map((x) => (x === old ? replacement : x)).filter((x, i, a) => a.indexOf(x) === i);
    else if (prop.kind === 'linkSub' && v?.obj === old) next = { obj: replacement, subs: [] };
    else if (prop.kind === 'linkSubList' && Array.isArray(v) && v.some((x) => x.obj === old)) next = v.map((x) => (x.obj === old ? { obj: replacement, subs: [] } : x));
    if (next !== v) { doc.setProp(parent, prop.key, next); changed.push(prop.key); }
  }
  if (!changed.length) throw codeError('badValue', `${p.label} does not use ${doc.get(old).label}`);
  return changed;
}
/** Of three picked objects: which is the parent, which input it drops and which takes its place (else picking order: old, new, parent). */
export function replaceRoles(doc, names) {
  const [a, b, c] = names;
  for (const [parent, x, y] of [[a, b, c], [b, a, c], [c, a, b]]) {
    const deps = doc.dependencies(doc.get(parent));
    if (deps.includes(x) && !deps.includes(y)) return { parent, old: x, replacement: y };
    if (deps.includes(y) && !deps.includes(x)) return { parent, old: y, replacement: x };
  }
  return { old: a, replacement: b, parent: c };
}
defineCommand('scad.replaceObject', {
  icon: 'scadReplaceObject', ko: '입력 바꾸기', en: 'Replace object', tipKo: '세 객체(부모, 그 입력 하나, 새 객체)를 고르면 부모가 그 입력 대신 새 객체를 씁니다.', tipEn: 'With three objects picked (a parent, one of its inputs and a new object), the parent uses the new object instead of that input.',
  enabled: (app) => Boolean(docOf(app)) && sel(app).length === 3,
  run: async (app) => {
    const doc = docOf(app);
    const r = replaceRoles(doc, sel(app));
    try { app.transact('scad.replaceObject', () => { replaceInput(doc, r.parent, r.old, r.replacement); doc.setView(r.replacement, 'Visibility', false); doc.setView(r.old, 'Visibility', true); }); } catch (error) { app.notify?.('error', error.detail || error.message); return null; }
    await app.recompute?.();
    app.select?.([{ obj: r.parent }]);
    return r;
  },
});

// ───────────────────────── reverse engineering

const revType = (id, def) => defineType(id, { wb: 'reverse', placement: false, children: (o) => [o.props.Source].filter(Boolean), ...def });
const revSource = (ko = '원본 (점 구름·메시·모양)', en = 'Source (points, mesh, shape)') => P('Source', 'link', null, L(ko, en, 'Fit'));
function cloudPoints(ctx, name, max = 20000) {
  const c = cloudOf(ctx.result(name));
  const F = c?.points;
  if (!F?.length) throw codeError('noPoints', name);
  const n = F.length / 3; const step = Math.max(1, Math.floor(n / max)); const out = [];
  for (let i = 0; i < n; i += step) if (Number.isFinite(F[3 * i])) out.push([F[3 * i], F[3 * i + 1], F[3 * i + 2]]);
  return out;
}
/** A kernel face through a grid of points of a fitted surface (evaluate(s, t), s and t in 0…1). */
function surfaceFace(R, evaluate, K = 25, degree = 3) {
  const oc = R.getOC();
  const arr = new oc.NCollection_Array2_gp_Pnt(1, K, 1, K);
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const p = evaluate(i / (K - 1), j / (K - 1)); arr.SetValue(i + 1, j + 1, new oc.gp_Pnt(p[0], p[1], p[2])); }
  const mk = new oc.GeomAPI_PointsToBSplineSurface();
  mk.Init(arr, Math.min(3, degree), 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-6);
  if (!mk.IsDone()) { mk.delete(); throw codeError('kernel', 'surface'); }
  const mkf = new oc.BRepBuilderAPI_MakeFace(mk.Surface(), 1e-7);
  const face = R.cast(mkf.Face());
  mkf.delete(); mk.delete();
  return face;
}

revType('rev.polynomial', {
  icon: 'revPolynomial', ko: '다항식 곡면 맞춤', en: 'Fitted polynomial surface', base: 'PolySurface',
  tipKo: '점들의 가장 잘 맞는 평면 위에서 높이 z = f(u, v) 를 다항식으로 맞춘 곡면', tipEn: 'A surface z = f(u, v) fitted as a polynomial over the points\' best plane',
  props: [
    revSource(),
    P('Degree', 'int', 2, L('차수', 'Degree', 'Surface', { min: 1, max: 8 })),
    P('Rms', 'float', 0, L('RMS 오차 (계산)', 'RMS error (computed)', 'Result', { readOnly: true })),
    P('MaxError', 'float', 0, L('최대 오차 (계산)', 'Max error (computed)', 'Result', { readOnly: true })),
    P('Count', 'int', 0, L('점 수 (계산)', 'Points (computed)', 'Result', { readOnly: true })),
  ],
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput', 'Source');
    let fit;
    try { fit = fitPolynomialSurface(cloudPoints(ctx, o.props.Source), o.props.Degree); } catch (error) { throw codeError('fitFailed', error.message); }
    o.props.Rms = round(fit.rms, 6); o.props.MaxError = round(fit.max, 6); o.props.Count = fit.count;
    const shape = surfaceFace(ctx.R, fit.evaluate, Math.max(12, 6 * fit.degree), Math.min(3, fit.degree));
    const { evaluate, height, ...plain } = fit;
    return { shape, fit: plain, info: { kind: 'polynomial', degree: fit.degree, rms: fit.rms, max: fit.max, count: fit.count } };
  },
});
createCommand('rev.polynomial', 'rev.polynomial', {
  icon: 'revPolynomial', tipKo: '점 구름·메시에 다항식 높이 곡면(z = f(u, v))을 맞춥니다.', tipEn: 'Fits a polynomial height surface (z = f(u, v)) to points or a mesh.',
  needs: (app) => sel(app).some((n) => meshLike(app, n) || resultOf(app, n)?.pointsFlat),
  from: (app) => ({ Source: sel(app).find((n) => meshLike(app, n) || resultOf(app, n)?.pointsFlat) }),
});

revType('rev.meshBoundary', {
  icon: 'revMeshBoundary', ko: '메시 가장자리 와이어', en: 'Wire from mesh boundary', base: 'Boundary',
  props: [revSource('메시', 'Mesh'), P('Loops', 'int', 0, L('고리 수 (계산)', 'Loops (computed)', 'Boundary', { readOnly: true }))],
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput', 'Source');
    const loops = boundaryPolylines(inputMesh(ctx, o.props.Source));
    o.props.Loops = loops.length;
    if (!loops.length) throw codeError('badValue', 'the mesh has no open border');
    const R = ctx.R;
    const wires = loops.map((pts) => R.assembleWire(pts.map((p, i) => R.makeLine(p, pts[(i + 1) % pts.length]))));
    const length = loops.reduce((s, pts) => s + pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); }, 0), 0);
    return { shape: wires.length === 1 ? wires[0] : R.makeCompound(wires), info: { loops: loops.length, points: loops.reduce((s, l) => s + l.length, 0), length } };
  },
});
createCommand('rev.meshBoundary', 'rev.meshBoundary', {
  icon: 'revMeshBoundary', tipKo: '메시의 열린 가장자리(구멍·테두리)를 닫힌 와이어로 만듭니다.', tipEn: 'Makes closed wires of a mesh\'s open borders (holes and outer edge).',
  needs: (app) => sel(app).some((n) => meshLike(app, n)), from: (app) => ({ Source: sel(app).find((n) => meshLike(app, n)) }), task: false,
});

const SEG_KINDS = ['Plane', 'Cylinder', 'Sphere'];
const SEG_LABELS = { Plane: { ko: '평면', en: 'Plane' }, Cylinder: { ko: '원기둥', en: 'Cylinder' }, Sphere: { ko: '구', en: 'Sphere' } };
revType('rev.manualSegment', {
  icon: 'revSegmentManual', ko: '손으로 고른 구간', en: 'Manual segment', base: 'ManualSegment', kind: 'mesh',
  tipKo: '고른 면에서 시작해 같은 평면·원기둥·구 위에 놓인 면들을 모은 메시 구간', tipEn: 'The facets around a picked one that lie on the same plane, cylinder or sphere, as a mesh segment',
  props: [
    revSource('메시', 'Mesh'),
    P('Seed', 'vector', [0, 0, 0], L('고른 점', 'Picked point', 'Segmentation')),
    P('Kind', 'enum', 'Plane', L('도형', 'Kind', 'Segmentation', { options: SEG_KINDS, optionLabels: SEG_LABELS })),
    P('Tolerance', 'length', 0, L('허용 오차 (0 = 자동)', 'Tolerance (0 = automatic)', 'Segmentation', { min: 0 })),
    P('SegmentColor', 'color', '#12b886', L('구간 색', 'Segment colour', 'Segmentation')),
    P('Facets', 'int', 0, L('면 수 (계산)', 'Facets (computed)', 'Result', { readOnly: true })),
  ],
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput', 'Source');
    let seg;
    try { seg = growPrimitiveSegment(inputMesh(ctx, o.props.Source), o.props.Seed, { kind: o.props.Kind, tolerance: o.props.Tolerance }); } catch (error) { throw codeError('fitFailed', error.message); }
    o.props.Facets = seg.facets.length;
    const col = hexToRgb(o.props.SegmentColor);
    const painted = paintFacets(seg.mesh, () => col);
    // Lifted a hair along the normals so it shows over the source mesh.
    const lift = meshBounds(seg.mesh).diagonal * 1e-3;
    const fit = seg.fit;
    const off = (p) => {
      const n = fit.kind === 'plane' ? fit.normal : fit.kind === 'sphere' ? (() => { const d = [p[0] - fit.center[0], p[1] - fit.center[1], p[2] - fit.center[2]]; const l = Math.hypot(...d) || 1; return d.map((x) => x / l); })()
        : (() => { const w = [p[0] - fit.base[0], p[1] - fit.base[1], p[2] - fit.base[2]]; const t = w[0] * fit.axis[0] + w[1] * fit.axis[1] + w[2] * fit.axis[2]; const d = [w[0] - t * fit.axis[0], w[1] - t * fit.axis[1], w[2] - t * fit.axis[2]]; const l = Math.hypot(...d) || 1; return d.map((x) => x / l); })();
      return [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift];
    };
    const V = painted.vertices;
    for (let i = 0; i < V.length; i += 3) { const q = off([V[i], V[i + 1], V[i + 2]]); V[i] = q[0]; V[i + 1] = q[1]; V[i + 2] = q[2]; }
    const plain = Object.fromEntries(Object.entries(fit).filter(([, v]) => typeof v !== 'function'));
    return meshResult(painted, { fit: plain, info: { kind: fit.kind, facets: seg.facets.length, rms: fit.rms, tolerance: seg.tolerance } });
  },
});
defineCommand('rev.segmentManual', {
  icon: 'revSegmentManual', ko: '손으로 구간 고르기', en: 'Manual segmentation', tipKo: '도형(평면·원기둥·구)을 정하고 메시의 면을 누르면, 그 면에서 같은 도형 위의 면들을 모아 구간을 만듭니다(Esc 로 끝).', tipEn: 'Choose a kind (plane, cylinder, sphere), then click facets of a mesh: each click collects the facets on that kind around it into a segment (Esc ends).',
  enabled: (app) => Boolean(docOf(app)) && (pickingNow('seg') || docOf(app).list().some((o) => isMeshResult(resultOf(app, o.name)))),
  checked: () => pickingNow('seg'),
  run: async (app) => {
    if (pickingNow('seg')) { picking.end(); return null; }
    const v = await app.form({ ko: '손으로 구간 고르기', en: 'Manual segmentation', icon: 'revSegmentManual', fields: [
      { key: 'kind', kind: 'enum', ko: '도형', en: 'Kind', value: 'Plane', options: SEG_KINDS.map((k) => ({ value: k, ...SEG_LABELS[k] })) },
      { key: 'tolerance', kind: 'length', ko: '허용 오차 (0 = 자동)', en: 'Tolerance (0 = automatic)', value: 0, min: 0 },
      { key: 'n', kind: 'note', ko: '확인을 누른 뒤 3D 보기에서 메시의 면을 누르세요.', en: 'After OK, click facets of a mesh in the 3D view.' },
    ] });
    if (!v) return null;
    const doc = docOf(app); const made = [];
    return startPicking(app, 'seg', {
      title: { ko: `구간 고르기: ${SEG_LABELS[v.kind].ko}`, en: `Pick segments: ${SEG_LABELS[v.kind].en}` },
      hover: (name) => (isMeshResult(doc.results.get(name)) && doc.get(name)?.type !== 'rev.manualSegment' ? labelOf(doc, name) : null),
      pick: async (name, p) => {
        if (!isMeshResult(doc.results.get(name)) || doc.get(name)?.type === 'rev.manualSegment') return true;
        let seg = null;
        app.transact('rev.segmentManual', () => { seg = doc.addObject('rev.manualSegment', { label: doc.uniqueLabel(`${SEG_LABELS[v.kind].en} segment`), props: { Source: name, Seed: p.map((x) => round(x, 6)), Kind: v.kind, Tolerance: v.tolerance, SegmentColor: PALETTE[made.length % PALETTE.length] } }).name; });
        made.push(seg);
        await app.recompute?.();
        const r = doc.results.get(seg);
        app.report?.(r?.error ? `${labelOf(doc, seg)}: ${r.error.message ?? r.error}` : T(app, `${labelOf(doc, seg)}: 면 ${r.info.facets}개 · RMS ${fmt(r.info.rms)} mm`, `${labelOf(doc, seg)}: ${r.info.facets} facets · RMS ${fmt(r.info.rms)} mm`), r?.error ? 'error' : 'log');
        return true;
      },
    });
  },
});

revType('rev.gridMesh', {
  icon: 'revGridMesh', ko: '격자 점 구름 삼각형', en: 'Structured cloud triangulation', base: 'GridMesh', kind: 'mesh',
  tipKo: '격자로 찍힌 점 구름(너비 × 높이)을 이웃 점끼리 이어 메시로 만듭니다.', tipEn: 'Joins a grid point cloud (width × height) into a mesh, neighbour to neighbour.',
  props: [
    revSource('점 구름 (격자)', 'Points (grid)'),
    P('Width', 'int', 0, L('격자 너비 (0 = 점 구름의 값)', 'Grid width (0 = the cloud\'s)', 'Grid', { min: 0 })),
    P('Height', 'int', 0, L('격자 높이 (0 = 점 구름의 값)', 'Grid height (0 = the cloud\'s)', 'Grid', { min: 0 })),
    P('MaxEdge', 'length', 0, L('최대 모서리 (0 = 점 간격의 4배)', 'Max edge (0 = 4 × spacing)', 'Grid', { min: 0 })),
    P('Cells', 'int', 0, L('이은 칸 (계산)', 'Cells joined (computed)', 'Result', { readOnly: true })),
  ],
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput', 'Source');
    const r = ctx.result(o.props.Source);
    const F = cloudOf(r)?.points;
    if (!F?.length) throw codeError('noPoints', o.props.Source);
    const w = o.props.Width > 0 ? o.props.Width : r.structured?.width ?? 0;
    const h = o.props.Height > 0 ? o.props.Height : r.structured?.height ?? Math.floor(F.length / 3 / Math.max(1, w));
    if (!(w >= 2 && h >= 2)) throw codeError('points.badGrid', `${w} × ${h}`);
    let g;
    try { g = gridTriangulation(F, w, h, { maxEdge: o.props.MaxEdge }); } catch (error) { throw codeError('points.badGrid', error.message); }
    if (!g.cells) throw codeError('mesh.empty');
    o.props.Cells = g.cells;
    return meshResult(g.mesh, { info: { width: w, height: h, cells: g.cells, skipped: g.skipped, maxEdge: g.maxEdge } });
  },
});
createCommand('rev.gridMesh', 'rev.gridMesh', {
  icon: 'revGridMesh', tipKo: '격자 구조로 지정한 점 구름을 바로 삼각형 메시로 잇습니다(빈 점·먼 점은 건너뜀).', tipEn: 'Triangulates a structured (grid) point cloud straight into a mesh (missing and far points are skipped).',
  needs: (app) => sel(app).some((n) => resultOf(app, n)?.pointsFlat),
  from: (app) => ({ Source: sel(app).find((n) => resultOf(app, n)?.pointsFlat) }), task: false,
});

// ───────────────────────── robot: tool shape, controller-language programs

addProps('rob.robot',
  P('ToolShape', 'link', null, L('공구 모양 (플랜지에 붙임)', 'Tool shape (on the flange)', 'Tool', { tip: { ko: '원점이 플랜지, +Z 가 공구 방향인 모양', en: 'A shape whose origin is the flange and +Z the tool direction' } })),
  P('ToolPlacement', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('공구 모양 배치 (플랜지 기준)', 'Tool shape placement (from the flange)', 'Tool')),
  P('ToolColor', 'color', '#9aa0a8', L('공구 색', 'Tool colour', 'Tool')),
);
const toolMeshCache = new WeakMap();
/** A robot result with its tool shape drawn on the flange (the TCP pose moved back by the tool length). */
export function withToolShape(res, props, doc) {
  const name = props.ToolShape;
  const r = name ? doc.results.get(name) : null;
  if (!r || r.error || !res?.tcp) return res;
  let m = toolMeshCache.get(r); if (!m) { m = resultMesh(r); toolMeshCache.set(r, m); }
  if (!m?.triangles?.length) return res;
  const tcp = Number(props.ToolLength) || 0;
  const flange = mul(res.tcp, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -tcp, 0, 0, 0, 1]);
  const at = mul(flange, matrixOfPlacement(props.ToolPlacement));
  const placed = transformMesh(m, at);
  const col = hexToRgb(props.ToolColor ?? '#9aa0a8');
  const C = new Float32Array(placed.vertices.length); for (let i = 0; i < C.length; i += 3) { C[i] = col[0]; C[i + 1] = col[1]; C[i + 2] = col[2]; }
  const base = res.mesh?.colors?.length === res.mesh?.vertices?.length ? res.mesh : { ...res.mesh, colors: new Float32Array(res.mesh.vertices.length).fill(0.7) };
  return { ...res, mesh: concatMeshes([base, { ...placed, colors: C }]), toolShape: name };
}
{
  const def = typeOf('rob.robot');
  if (def && !def.toolShapeWrapped) {
    const build = def.build; const children = def.children; const hides = def.hides;
    def.build = (o, ctx) => { const res = build(o, ctx); if (o.props.ToolShape) { ctx.result(o.props.ToolShape); return withToolShape(res, o.props, ctx.doc); } return res; };
    def.children = (o, doc) => [...(children?.(o, doc) ?? []), o.props.ToolShape].filter(Boolean);
    def.hides = (o) => [...(hides?.(o) ?? []), o.props.ToolShape].filter(Boolean);
    def.toolShapeWrapped = true;
    ROBOT_RESULT_HOOKS.push((res, rob, doc) => withToolShape(res, rob.props, doc));
  }
}
const robots = (app) => sel(app).filter((n) => docOf(app)?.get(n)?.type === 'rob.robot');
defineCommand('rob.addToolShape', {
  icon: 'robAddToolShape', ko: '공구 모양 붙이기', en: 'Add tool shape', tipKo: '로봇과 모양을 함께 고르면 그 모양을 플랜지에 공구로 붙입니다(모양의 원점 = 플랜지, +Z = 공구 방향). 공구 끝을 공구 중심(TCP)으로 삼을 수 있습니다.', tipEn: 'With a robot and a shape picked, attaches the shape to the flange as the tool (its origin is the flange, +Z the tool direction); the TCP can go to the tool tip.',
  enabled: (app) => robots(app).length === 1 && sel(app).some((n) => !robots(app).includes(n) && meshLike(app, n)),
  run: async (app) => {
    const doc = docOf(app); const robot = robots(app)[0];
    const tool = sel(app).find((n) => n !== robot && meshLike(app, n));
    const m = resultMesh(resultOf(app, tool));
    const tip = m ? meshBounds(m).max[2] : 0;
    const v = await app.form({ ko: '공구 모양 붙이기', en: 'Add tool shape', icon: 'robAddToolShape', fields: [
      { key: 'tcp', kind: 'bool', ko: `공구 끝(Z ${fmt(tip, 2)} mm)을 공구 중심으로`, en: `Tool tip (Z ${fmt(tip, 2)} mm) as the TCP`, value: tip > 0 },
      { key: 'color', kind: 'color', ko: '공구 색', en: 'Tool colour', value: doc.get(tool)?.view?.ShapeColor ?? '#9aa0a8' },
    ] });
    if (!v) return null;
    app.transact('rob.addToolShape', () => {
      doc.setProp(robot, 'ToolShape', tool);
      doc.setProp(robot, 'ToolColor', v.color);
      if (v.tcp && tip > 0) doc.setProp(robot, 'ToolLength', round(tip, 6));
      doc.setView(tool, 'Visibility', false);
    });
    await app.recompute?.();
    return tool;
  },
});

const trajectoryOf = (app) => {
  const doc = docOf(app); if (!doc) return null;
  return sel(app).find((n) => doc.get(n)?.type === 'rob.trajectory') ?? doc.ofType('rob.trajectory').at(-1)?.name ?? null;
};
/** A trajectory's KRL program text (compact or full subroutine). */
export function trajectoryKrl(doc, traj, { full = false } = {}) {
  const r = doc.results.get(traj);
  if (!r?.plan) throw codeError('badValue', 'the trajectory has an error');
  const rob = doc.get(r.robotName);
  void robotOf(rob.props);
  return krlProgram(doc.get(traj).label, r.waypoints, r.plan, { base: r.base, tcp: r.tcp, full });
}
for (const [id, full, icon, ko, en, tipKo, tipEn] of [
  ['rob.exportKrlCompact', false, 'robExportKrlCompact', '로봇 제어 언어(KRL) 내보내기 — 간단', 'Export KRL program (compact)', '궤적을 로봇 제어 언어(KRL)의 간단한 서브루틴(.src: 위치를 줄마다 적은 PTP·LIN)으로 저장합니다.', 'Saves the trajectory as a compact subroutine in the robot controller language (KRL) (.src: PTP and LIN with inline positions).'],
  ['rob.exportKrlFull', true, 'robExportKrlFull', '로봇 제어 언어(KRL) 내보내기 — 전체', 'Export KRL program (full)', '궤적을 로봇 제어 언어(KRL)의 전체 서브루틴(.src: 점 선언, 공구·기준 좌표, 속도·가속 설정, 원위치에서 시작·끝)으로 저장합니다.', 'Saves the trajectory as a full subroutine in the robot controller language (KRL) (.src: declared points, tool and base frames, speeds and accelerations, starting and ending at home).'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => Boolean(trajectoryOf(app)),
    run: async (app) => {
      await app.recompute?.();
      const doc = docOf(app); const traj = trajectoryOf(app);
      let text;
      try { text = trajectoryKrl(doc, traj, { full }); } catch { app.notify?.('error', T(app, '궤적에 오류가 있습니다.', 'The trajectory has an error.')); return null; }
      const file = `${String(doc.get(traj).label).replace(/[\\/:*?"<>|\s]+/g, '_')}${full ? '' : '_compact'}.src`;
      await app.saveFile(file, text, 'text/plain', 'src');
      return file;
    },
  });
}

// ───────────────────────── toolbars and menus (grown drop-downs: no toolbar row gets wider)

export const LEFTOVER_COMMANDS = ['asm.activate', 'draft.addConstruction', 'draft.autoGroup', 'draft.subelementHighlight', 'ins.inspectElement', 'mat.inspectAppearance',
  'mesh.facetInfo', 'mesh.polySegment', 'mesh.remesh', 'scad.colorCodeShape', 'scad.expandPlacements', 'scad.explodeGroup', 'scad.increaseTolerance', 'scad.removeSubtree', 'scad.replaceObject',
  'rev.polynomial', 'rev.meshBoundary', 'rev.segmentManual', 'rev.gridMesh', 'rob.addToolShape', 'rob.exportKrlCompact', 'rob.exportKrlFull'];

function grow(wbId, icon, ids) {
  const wb = WORKBENCHES.get(wbId); if (!wb) return false;
  const f = wb.toolbars.flatMap((t) => t.items).find((it) => typeof it === 'object' && it?.flyout && it.icon === icon);
  if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id);
  return Boolean(f);
}
/** Turns a plain toolbar item into a drop-down holding it and `ids` (the row keeps its width). */
function toFlyout(wbId, item, ids, label) {
  const wb = WORKBENCHES.get(wbId); if (!wb) return false;
  for (const bar of wb.toolbars) {
    const i = bar.items.indexOf(item);
    if (i >= 0) { bar.items[i] = { flyout: [item, ...ids], icon: COMMANDS.get(item)?.icon ?? item, ...label }; return true; }
  }
  return false;
}
/** Adds items to a workbench's first menu (or a sub-menu whose icon is `subIcon`). */
function addMenu(wbId, items, subIcon = null) {
  const wb = WORKBENCHES.get(wbId); const menu = wb?.menus?.[0]; if (!menu) return;
  const sub = subIcon ? menu.items.find((it) => it?.sub?.icon === subIcon) : null;
  const target = sub ? sub.sub.items : menu.items;
  const fresh = items.filter((x) => x === '-' || !target.includes(x));
  if (fresh.some((x) => x !== '-')) target.push(...fresh);
}
{
  const done = globalThis.__leftoverGapsMenus ??= new Set();
  const once = (key, fn) => { if (done.has(key)) return; done.add(key); fn(); };
  once('assembly', () => { grow('assembly', 'asmNewPart', ['asm.activate']); addMenu('assembly', ['-', 'asm.activate']); });
  once('draft', () => {
    grow('draft', 'draftLayer', ['draft.autoGroup']);
    grow('draft', 'draftConstructionMode', ['draft.addConstruction']);
    grow('draft', 'draftEdit', ['draft.subelementHighlight']);
    addMenu('draft', ['-', 'draft.autoGroup', 'draft.addConstruction'], 'draftLayerManager');
    addMenu('draft', ['-', 'draft.subelementHighlight'], 'draftMove');
  });
  once('inspection', () => { toFlyout('inspection', 'ins.stats', ['ins.inspectElement'], { ko: '통계·점 편차', en: 'Statistics and point deviation' }); addMenu('inspection', ['-', 'ins.inspectElement']); });
  once('material', () => { grow('material', 'matModels', ['mat.inspectAppearance']); addMenu('material', ['mat.inspectAppearance']); });
  once('mesh', () => {
    grow('mesh', 'meshEvaluateRepair', ['mesh.facetInfo']);
    grow('mesh', 'meshTools', ['mesh.remesh', 'mesh.polySegment']);
    addMenu('mesh', ['mesh.facetInfo'], 'meshEvaluateRepair');
    addMenu('mesh', ['mesh.polySegment'], 'meshSegmentBestFit');
    addMenu('mesh', ['mesh.remesh']);
  });
  once('scad', () => {
    grow('scad', 'scadTransforms', ['scad.explodeGroup', 'scad.expandPlacements', 'scad.replaceObject', 'scad.removeSubtree', 'scad.colorCodeShape', 'scad.increaseTolerance']);
    addMenu('scad', ['-', { sub: { ko: 'CSG 트리 도구', en: 'CSG tree tools', icon: 'scadExplodeGroup', items: ['scad.explodeGroup', 'scad.expandPlacements', 'scad.replaceObject', 'scad.removeSubtree', '-', 'scad.colorCodeShape', 'scad.increaseTolerance'] } }]);
  });
  once('reverse', () => {
    grow('reverse', 'revBSplineCurve', ['rev.polynomial', 'rev.meshBoundary', 'rev.segmentManual', 'rev.gridMesh']);
    addMenu('reverse', ['-', 'rev.polynomial', 'rev.meshBoundary', 'rev.segmentManual', 'rev.gridMesh']);
  });
  once('robot', () => {
    grow('robot', 'robSetHome', ['rob.addToolShape']);
    grow('robot', 'robEdgeTrajectory', ['rob.exportKrlCompact', 'rob.exportKrlFull']);
    addMenu('robot', ['-', 'rob.addToolShape', 'rob.exportKrlCompact', 'rob.exportKrlFull']);
  });
}

void makeMesh; void edgeStats;
export const LEFTOVER_GAPS_LOADED = true;
