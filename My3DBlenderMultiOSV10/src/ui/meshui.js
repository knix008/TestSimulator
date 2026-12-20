// Editing a mesh in a 3D view: the cage, choosing (clicks, loops, rings, paths, regions), the knife, building polygon by polygon, drawing a box,
// and the menus and keys of it all. The view hands over what it is made of and asks this module; see createMeshUi's `view`.
import * as THREE from 'three';
import { activeObject, worldMatrix } from '../core/doc.js';
import { sharedEdges } from '../core/edgecache.js';
import { edgeKey, edgeSelection, faceCenter, faceNormal, selectedFaces, triangulateFace, v3 } from '../core/mesh.js';
import { hasHidden, hiddenEdges, hiddenFaces, hiddenVerts } from '../core/meshhide.js';
import { SIMILAR, activeElement, deselectElements, keyEnds, selectElements, selectionOf } from '../core/meshsel.js';
import { combine, option } from '../core/mouse.js';
import { colorsOf } from '../core/namedvalues.js';
import { KINDS } from '../core/transformkinds.js';
import { registerTools } from './meshtoolview.js';
import { faceOnRay, nearest } from './meshseen.js';
import { svg } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { openMenu } from './menus.js';
import './meshwords.js';

const overlay = (id, body) => svg(`<svg class="knife-line" data-testid="${id}" style="display:none">${body}</svg>`);

/**
 * `view`: { root, canvas, scene, state, tool (the session's), project(p), cast(x, y) → raycaster, camera(), mouse(), size(), frame() (the camera's
 * share of the view), buildCage(), redraw(), update(), startModal(type, options), opItem, algoItem, ask(items), objects (its menus),
 * worldVerts(obj), seen(obj) (meshseen.js), plane(x, y, through), rootPoint() }
 */
export function createMeshUi(app, view) {
  const { project } = view;
  const object = () => { const o = activeObject(app.doc); return app.doc.mode === 'EDIT' && o?.type === 'MESH' ? o : null; };
  const modeOf = (mesh) => mesh.selMode ?? 'vert';

  // ─────────────── the view, as operators see it
  const viewNow = () => {
    const c = view.camera();
    const e = c.matrixWorld.elements;
    const { w, h } = view.size();
    const matrix = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    const share = view.frame();
    const render = app.doc.render;
    return {
      eye: c.isOrthographicCamera ? null : [e[12], e[13], e[14]], dir: [-e[8], -e[9], -e[10]], turn: [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]], matrix: matrix.elements.slice(), size: [w, h],
      camera: share ? { matrix: new THREE.Matrix4().makeScale(1 / share[0], 1 / share[1], 1).multiply(new THREE.Matrix4().makeTranslation(-(share[2] ?? 0), -(share[3] ?? 0), 0)).multiply(matrix).elements.slice(), size: [render.width, render.height] } : null,
    };
  };

  // Operators that ask for the view get the one last worked in.
  const serve = () => { app.ctx.view = viewNow; };
  serve();

  // ─────────────── the cage
  const ACTIVE = { vert: new THREE.PointsMaterial({ color: 0xffffff, size: 6, sizeAttenuation: false }), edge: new THREE.LineBasicMaterial({ color: 0xffffff }), face: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }) };
  const cage = (group, mats) => {
    const obj = object();
    if (!obj) return false;
    group.matrix.copy(worldMatrix(app.doc, obj));
    group.matrixWorldNeedsUpdate = true;
    const mesh = obj.data;
    const mode = modeOf(mesh);
    const { map: edges, keys, list: edgeList } = sharedEdges(mesh);
    const gone = hasHidden(mesh) ? { v: hiddenVerts(mesh), f: hiddenFaces(mesh), e: hiddenEdges(mesh, edges) } : null;
    const chosenF = new Set(selectedFaces(mesh));
    const at = mesh.verts;
    const on = new Uint8Array(at.length);
    for (const i of mesh.selV ?? []) on[i] = 1;
    const chosenE = mode === 'face' ? null : edgeSelection(mesh);
    const hiddenE = mesh.hideE?.length ? new Set(mesh.hideE) : null;
    const chosenEdge = (key, e) => (mode === 'face' ? e.faces.some((f) => chosenF.has(f)) : chosenE ? chosenE.has(key) : Boolean(on[e.a] && on[e.b]) && !hiddenE?.has(key));
    /** Every part is a list of what it shows: a vertex, or −1 − f for the middle of face f. So it can follow when vertices move (vertdrag.js). */
    const add = (Kind, from, mat) => {
      if (!from.length) return;
      const places = new Float32Array(from.length * 3);
      from.forEach((v, i) => { const p = v >= 0 ? at[v] : faceCenter(mesh, mesh.faces[-1 - v]); places[i * 3] = p[0]; places[i * 3 + 1] = p[1]; places[i * 3 + 2] = p[2]; });
      const part = new Kind(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(places, 3)), mat);
      part.frustumCulled = false;
      part.userData.from = Int32Array.from(from);
      group.add(part);
    };
    const [plain, chosen] = [[], []];
    edgeList.forEach((e, i) => { if (!gone?.e.has(keys[i])) (chosenEdge(keys[i], e) ? chosen : plain).push(e.a, e.b); });
    add(THREE.LineSegments, plain, mats.edge);
    add(THREE.LineSegments, chosen, mats.edgeSel);
    for (const kind of ['crease', 'sharp', 'seam']) {
      const pts = [];
      for (const key in mesh.marks?.[kind] ?? {}) { const [a, b] = keyEnds(key); if (at[a] && at[b] && !gone?.e.has(key)) pts.push(a, b); }
      add(THREE.LineSegments, pts, mats[kind]);
    }
    if (mode !== 'face') {
      const [off, set] = [[], []];
      for (let i = 0; i < at.length; i++) if (!gone?.v.has(i)) (on[i] ? set : off).push(i);
      add(THREE.Points, off, mats.vert);
      add(THREE.Points, set, mats.vertSel);
    }
    const active = activeElement(mesh);
    const [open, filled, lit, dots] = [[], [], [], []];
    mesh.faces.forEach((face, f) => {
      if (gone?.f.has(f)) return;
      const list = mode === 'face' && f === active ? lit : chosenF.has(f) ? filled : open;
      if (face.length === 3) { list.push(face[0], face[1], face[2]); if (list === lit) filled.push(face[0], face[1], face[2]); } else for (const tri of triangulateFace(mesh, face)) for (const k of tri) { list.push(face[k]); if (list === lit) filled.push(face[k]); }
      if (mode === 'face') dots.push(-1 - f);
    });
    add(THREE.Mesh, open, mats.face);
    add(THREE.Mesh, filled, mats.faceSel);
    add(THREE.Mesh, lit, ACTIVE.face);
    add(THREE.Points, dots, mats.vert);
    if (mode === 'vert' && active != null && at[active]) add(THREE.Points, [active], ACTIVE.vert);
    if (mode === 'edge' && active) { const [a, b] = keyEnds(active); if (at[a] && at[b]) add(THREE.LineSegments, [a, b], ACTIVE.edge); }
    return true;
  };

  // ─────────────── what the pointer is over
  /** The element under a place of the view: { vert }, { edge } or { face }, or null. `kinds`: which ones count, the first found wins. */
  const under = (obj, x, y, kinds = [modeOf(obj.data)], reach = option(app.settings, 'selectRadius')) => {
    const mesh = obj.data;
    const gone = { v: hiddenVerts(mesh), f: hiddenFaces(mesh) };
    const seen = view.seen(obj);
    const look = {
      vert() {
        const { on } = seen.all();
        const near = [];
        for (let i = 0; i < mesh.verts.length; i++) { const d = Math.hypot(on[i * 3] - x, on[i * 3 + 1] - y); if (d < reach && on[i * 3 + 2] < 1 && !gone.v.has(i)) near.push([d, i]); }
        const best = nearest(near, (i) => seen.covered(seen.all().of(i)));
        return best == null ? null : { vert: best };
      },
      edge() {
        const { on } = seen.all();
        const { map, keys, list } = sharedEdges(mesh);
        const out = hiddenEdges(mesh, map);
        const near = [];
        for (let i = 0; i < list.length; i++) {
          const [a, b] = [list[i].a * 3, list[i].b * 3];
          const [dx, dy] = [on[b] - on[a], on[b + 1] - on[a + 1]];
          const k = Math.max(0, Math.min(1, ((x - on[a]) * dx + (y - on[a + 1]) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(on[a] + dx * k - x, on[a + 1] + dy * k - y);
          if (d < reach * 0.72 && on[a + 2] < 1 && on[b + 2] < 1 && !out.has(keys[i])) near.push([d, list[i]]);
        }
        const best = nearest(near, (e) => seen.covered(seen.at(v3.lerp(mesh.verts[e.a], mesh.verts[e.b], 0.5))));
        return best ? { edge: best } : null;
      },
      face() { const hit = onFace(obj, x, y, gone.f); return hit ? { face: hit.face } : null; },
    };
    for (const kind of kinds) { const hit = look[kind](); if (hit) return hit; }
    return null;
  };
  /** The nearest face the line of sight meets, and where (in the world). */
  const onFace = (obj, x, y, gone = hiddenFaces(obj.data)) => {
    const { ray } = view.cast(x, y);
    const own = ray.clone();
    const back = worldMatrix(app.doc, obj).clone().invert();
    own.origin.applyMatrix4(back);
    const e = back.elements;
    const { x: dx, y: dy, z: dz } = ray.direction;
    const best = faceOnRay(obj.data, own.origin.toArray(), [e[0] * dx + e[4] * dy + e[8] * dz, e[1] * dx + e[5] * dy + e[9] * dz, e[2] * dx + e[6] * dy + e[10] * dz], gone);
    return best && { face: best.face, at: ray.at(best.t, new THREE.Vector3()).toArray() };
  };
  const pick = (obj, x, y) => under(obj, x, y);
  const elementOf = (p) => (p.vert != null ? p.vert : p.edge ? edgeKey(p.edge.a, p.edge.b) : p.face);
  const isOn = (mesh, p) => selectionOf(mesh).includes(elementOf(p));
  /** `how`: 'set', 'toggle' (Shift click), 'add' or 'sub'. */
  const applyPick = (obj, p, how) => {
    const mesh = obj.data;
    if (!p) { if (how === 'set' && option(app.settings, 'clickEmptyDeselects')) selectElements(mesh, {}); return; }
    const el = elementOf(p);
    const list = { [p.vert != null ? 'verts' : p.edge ? 'edges' : 'faces']: [el] };
    if (how === 'set') selectElements(mesh, list);
    else if (how === 'sub' || (how === 'toggle' && isOn(mesh, p))) deselectElements(mesh, [el]);
    // What is chosen last is the active one.
    else { if (isOn(mesh, p)) deselectElements(mesh, [el]); selectElements(mesh, list, true); }
  };
  /** The number an element has where vertices, edges and faces are counted one after the other. */
  const numberOf = (mesh, p) => { if (p.vert != null) return p.vert; const { keys } = sharedEdges(mesh); return mesh.verts.length + (p.edge ? keys.indexOf(edgeKey(p.edge.a, p.edge.b)) : keys.length + p.face); };
  /** A click that is more than choosing one thing. `e`: what was held. Returns whether it was. */
  const click = (p, e) => {
    serve();
    const obj = object();
    if (!obj) return false;
    if (e.button === 2) { if (!e.ctrlKey || e.altKey || e.shiftKey) return false; const c = new THREE.Vector3(...view.middle()); app.op('mesh.dupli_extrude_cursor', { location: view.plane(p.x, p.y, c).toArray(), view: viewNow() }); return true; }
    if (e.altKey) {
      const hit = under(obj, p.x, p.y, ['edge'], 60);
      if (!hit) return true;
      app.op(e.ctrlKey ? 'mesh.edgering_select' : 'mesh.loop_select', { a: hit.edge.a, b: hit.edge.b, toggle: e.shiftKey });
      return true;
    }
    if (e.ctrlKey) {
      // On something chosen, Ctrl takes it out; on anything else it goes there from the active element, with Shift filling in between.
      const hit = pick(obj, p.x, p.y);
      if (!hit || isOn(obj.data, hit) || activeElement(obj.data) == null) return false;
      return app.op('mesh.shortest_path_pick', { index: numberOf(obj.data, hit), use_fill: e.shiftKey });
    }
    return false;
  };
  const region = (inside, how) => {
    const obj = object();
    if (!obj) return false;
    const mesh = obj.data;
    const mode = modeOf(mesh);
    const seen = view.seen(obj);
    const gone = { v: hiddenVerts(mesh), f: hiddenFaces(mesh) };
    const s = {};
    let hit = [];
    if (mode === 'face') mesh.faces.forEach((face, f) => { if (gone.f.has(f)) return; seen.at(faceCenter(mesh, face), s); if (inside(s) && !seen.covered(s)) hit.push(f); });
    else {
      const places = seen.all();
      const within = new Uint8Array(mesh.verts.length);
      for (let i = 0; i < within.length; i++) if (inside(places.of(i, s)) && (mode === 'edge' || (!gone.v.has(i) && !seen.covered(s)))) { within[i] = 1; if (mode === 'vert') hit.push(i); }
      if (mode === 'edge') {
        const { map, keys, list } = sharedEdges(mesh);
        const out = hiddenEdges(mesh, map);
        const shown = (i) => !out.has(keys[i]) && !seen.covered(seen.at(v3.lerp(mesh.verts[list[i].a], mesh.verts[list[i].b], 0.5), s));
        list.forEach((e, i) => { if (within[e.a] && within[e.b] && shown(i)) hit.push(keys[i]); });
        // With no whole edge inside, the ones that pass through count.
        const { on } = places;
        const passes = (e) => { for (let k = 0; k <= 8; k++) { for (const [c, at] of [['x', 0], ['y', 1], ['z', 2]]) s[c] = on[e.a * 3 + at] + ((on[e.b * 3 + at] - on[e.a * 3 + at]) * k) / 8; if (inside(s)) return true; } return false; };
        if (!hit.length) list.forEach((e, i) => { if (passes(e) && shown(i)) hit.push(keys[i]); });
      }
    }
    selectElements(mesh, { [{ vert: 'verts', edge: 'edges', face: 'faces' }[mode]]: combine(selectionOf(mesh), hit, how) });
    return true;
  };

  // ─────────────── the tools that take the pointer
  const tools = registerTools(app, view, { object, under, onFace, viewNow, overlay });

  // ─────────────── menus
  const item = (id, props, label, opts = {}) => { const row = view.opItem(id, props, label, opts); return opts.run ? { ...row, onClick: opts.run } : row; };
  const sub = (label, icon, items, testid) => ({ label, icon, items, testid });
  /** An operator, and then moving what it made with the pointer. */
  const then = (id, props, type, options) => () => { if (app.op(id, props)) view.startModal(type, { wasNew: true, ...options }); };
  const normalWay = () => { const o = object(); const faces = selectedFaces(o.data); const n = faces.reduce((s, f) => v3.add(s, faceNormal(o.data, o.data.faces[f])), [0, 0, 0]); return v3.len(n) > 1e-6 ? new THREE.Vector3(...v3.norm(n)).transformDirection(worldMatrix(app.doc, o)) : null; };
  const extrudes = {
    region: () => view.extrude(),
    edges: then('mesh.extrude_edges_move', {}, 'G', { label: t('Extrude Edges', '엣지 돌출') }),
    verts: then('mesh.extrude_vertices_move', {}, 'G', { label: t('Extrude Vertices', '꼭짓점 돌출') }),
    manifold: () => { const way = normalWay(); if (way) manifold(way); },
    normals: then('mesh.extrude_region_shrink_fatten', { value: 0 }, 'SHRINKFATTEN', { label: t('Extrude Along Normals', '노멀 방향으로 돌출') }),
    faces: then('mesh.extrude_faces_move', { value: 0 }, 'SHRINKFATTEN', { label: t('Extrude Individual Faces', '면마다 돌출') }),
  };
  const manifold = (way) => tools.slideValue({ id: 'mesh.extrude_manifold', label: t('Extrude Manifold', '다양체 돌출'), along: way, props: (d) => ({ value: way.clone().multiplyScalar(d).toArray() }) });
  const ripAt = (props, id = 'mesh.rip_move') => { const m = view.mouse(); const c = new THREE.Vector3(...view.middle()); if (app.op(id, { ...props, value: [0, 0, 0], location: view.plane(m.x, m.y, c).toArray() })) view.startModal('G', { wasNew: true, label: id === 'mesh.rip_move' ? t('Rip', '찢기') : t('Extend Vertices', '꼭짓점 늘이기') }); };
  const transform = () => sub(t('Transform', '트랜스폼'), 'tool-transform', [
    { label: t('Move', '이동'), icon: 'tool-move', shortcut: 'G', onClick: () => view.startModal('G') }, { label: t('Rotate', '회전'), icon: 'tool-rotate', shortcut: 'R', onClick: () => view.startModal('R') }, { label: t('Scale', '크기'), icon: 'tool-scale', shortcut: 'S', onClick: () => view.startModal('S') },
    null, ...[['SHRINKFATTEN', 'mesh.shrink_fatten'], ['TOSPHERE', 'mesh.to_sphere'], ['SHEAR'], ['BEND'], ['PUSHPULL'], ['EDGESLIDE'], ['VERTSLIDE']].map(([mode, own]) => ({ ...item(own ?? KINDS[mode].op, undefined, nameOf(KINDS[mode])), onClick: () => view.startModal(mode) })),
    null, item('transform.mirror'), item('transform.vertex_warp'), item('mesh.vertices_randomize'),
  ]);
  const extrudeItems = () => {
    const mode = modeOf(object().data);
    return [
      item('mesh.extrude_region', undefined, t('Extrude', '돌출'), { run: extrudes.region }),
      ...(mode === 'face' ? [item('mesh.extrude_region_shrink_fatten', undefined, undefined, { run: extrudes.normals }), item('mesh.extrude_faces_move', undefined, undefined, { run: extrudes.faces }), item('mesh.extrude_manifold', undefined, undefined, { run: extrudes.manifold }), item('mesh.extrude_individual')] : []),
      ...(mode !== 'vert' ? [item('mesh.extrude_edges_move', undefined, undefined, { run: extrudes.edges })] : []),
      item('mesh.extrude_vertices_move', undefined, undefined, { run: extrudes.verts }),
      null, item('mesh.extrude_context'), item('mesh.extrude_repeat', { offset: [0, 0, 0.5], steps: 4 }), item('mesh.dupli_extrude_cursor', { location: [...app.doc.cursor] }), item('mesh.spin'), item('mesh.screw', { center: [...app.doc.cursor] }),
    ];
  };
  const mergeItems = () => [...['CENTER', 'CURSOR', 'FIRST', 'LAST'].map((type) => item('mesh.merge', { type }, enumName(type))), item('mesh.edge_collapse', undefined, t('Collapse', '접기')), null, item('mesh.remove_doubles')];
  const splitItems = () => [item('mesh.split', undefined, t('Selection', '선택')), null, item('mesh.edge_split', { type: 'EDGE' }, t('Faces by Edges', '엣지로 면 나누기')), item('mesh.edge_split', { type: 'VERT' }, t('Faces & Edges by Vertices', '꼭짓점으로 면과 엣지 나누기'))];
  const deleteItems = () => [...[['VERT', t('Vertices', '꼭짓점'), 'mesh-vertex'], ['EDGE', t('Edges', '엣지'), 'mesh-edge'], ['FACE', t('Faces', '면'), 'mesh-face'], ['ONLY_FACE', t('Only Faces', '면만'), 'mesh-hole']].map(([type, label, icon]) => item('mesh.delete', { type }, label, { icon })),
    null, item('mesh.dissolve_verts'), item('mesh.dissolve_edges'), item('mesh.dissolve_faces'), item('mesh.dissolve_mode'), null, item('mesh.dissolve_limited'), item('mesh.delete_edgeloop')];
  const vertexItems = () => [
    ...extrudeItems().filter((x) => x && /vertices_move/.test(x.op ?? '')), item('mesh.bevel', { affect: 'VERTICES' }, t('Bevel Vertices', '꼭짓점 베벨')), null,
    item('mesh.edge_face_add'), item('mesh.vert_connect_path'), item('mesh.vert_connect'), null,
    item('mesh.rip_move', undefined, undefined, { run: () => ripAt({}) }), item('mesh.rip_move', { use_fill: true }, t('Rip and Fill', '찢고 메우기'), { run: () => ripAt({ use_fill: true }) }), item('mesh.rip_edge_move', undefined, undefined, { run: () => ripAt({}, 'mesh.rip_edge_move') }), null,
    item('mesh.vertices_smooth'), item('mesh.vertices_smooth_laplacian'), null, sub(t('Merge', '병합'), 'merge', mergeItems()), null,
    sub(t('Hooks', '훅'), 'mod-hook', view.objects.hookItems(), 'menu-hooks'), sub(t('Vertex Groups', '꼭짓점 그룹'), 'mod-weight', view.objects.groupItems(), 'menu-vertex-groups'), item('object.vertex_parent_set'),
    ...(object().data.shapeKeys?.length ? [null, item('mesh.blend_from_shape'), item('mesh.shape_propagate_to_all')] : []),
  ];
  const edgeItems = () => [
    item('mesh.extrude_edges_move', undefined, undefined, { run: extrudes.edges }), item('mesh.bevel', { affect: 'EDGES' }, t('Bevel Edges', '엣지 베벨')), item('mesh.bridge_edge_loops'), item('mesh.screw', { center: [...app.doc.cursor] }), null,
    item('mesh.loopcut', undefined, undefined, { run: () => view.loopCut() }), item('mesh.loopcut_slide', undefined, undefined, { run: () => tools.loopCutSlide() }), item('mesh.subdivide'), item('mesh.subdivide_edgering'), item('mesh.unsubdivide'), null,
    item('mesh.edge_rotate', undefined, t('Rotate Edge CW', '엣지 시계 방향 돌리기')), item('mesh.edge_rotate', { use_ccw: true }, t('Rotate Edge CCW', '엣지 반시계 방향 돌리기')), null,
    item('mesh.edge_slide'), item('mesh.offset_edge_loops_slide', undefined, undefined, { run: () => tools.slideFactor('mesh.offset_edge_loops_slide', t('Offset Edge Slide', '엣지 루프 띄워 밀기')) }), item('mesh.offset_edge_loops'), item('mesh.rip', undefined, undefined, { run: () => ripAt({}) }), item('mesh.edge_split'), null,
    item('mesh.mark_seam'), item('mesh.mark_seam', { clear: true }, t('Clear Seam', '심 지우기')), item('mesh.mark_sharp'), item('mesh.mark_sharp', { clear: true }, t('Clear Sharp', '샤프 지우기')), item('mesh.mark_sharp_angle'), item('mesh.set_sharpness_by_angle'), item('mesh.crease'), null,
    item('mesh.mark_freestyle_edge', undefined, undefined, { icon: 'curve' }), item('mesh.mark_freestyle_edge', { clear: true }, t('Clear Freestyle Edge', 'Freestyle 엣지 표시 지우기'), { icon: 'curve' }),
  ];
  const faceItems = () => [
    ...extrudeItems().filter((x) => x && /shrink_fatten|faces_move|manifold/.test(x.op ?? '')), item('mesh.inset'), item('mesh.poke'), item('mesh.solidify'), item('mesh.wireframe'), null,
    item('mesh.quads_convert_to_tris'), item('mesh.tris_convert_to_quads'), item('mesh.beautify_fill'), item('mesh.flip_quad_tessellation'), null,
    item('mesh.edge_face_add', undefined, t('Fill', '메우기')), item('mesh.fill_grid'), item('mesh.fill_holes'), item('mesh.convex_hull'), null,
    item('mesh.intersect'), sub(t('Intersect (Boolean)', '교차 (불리언)'), 'mod-boolean', booleans()), item('mesh.face_split_by_edges'), null,
    item('mesh.faces_shade_smooth'), item('mesh.faces_shade_flat'), null,
    item('mesh.mark_freestyle_face', undefined, undefined, { icon: 'curve' }), item('mesh.mark_freestyle_face', { clear: true }, t('Clear Freestyle Face', 'Freestyle 면 표시 지우기'), { icon: 'curve' }),
  ];
  const booleans = () => ['DIFFERENCE', 'UNION', 'INTERSECT'].map((operation) => ({ ...view.algoItem('mesh.intersect_boolean', { operation }, enumName(operation)), testid: `mesh-boolean-${operation}` }));
  const normalItems = () => [
    item('mesh.flip_normals'), item('mesh.normals_make_consistent'), item('mesh.normals_make_consistent', { inside: true }, t('Recalculate Inside', '안쪽으로 다시 계산')), item('mesh.set_normals_from_faces'), null,
    item('mesh.point_normals'), item('mesh.merge_normals'), item('mesh.split_normals'), sub(t('Average', '평균'), 'mesh-normal', ['CUSTOM_NORMAL', 'FACE_AREA', 'CORNER_ANGLE'].map((type) => item('mesh.average_normals', { average_type: type }, enumName(type)))), item('mesh.smooth_normals'), null,
    sub(t('Normal Vector', '노멀 벡터'), 'mesh-normal', [['COPY', t('Copy', '복사'), 'copy'], ['PASTE', t('Paste', '붙여넣기'), 'paste'], ['ADD', t('Add', '더하기'), 'add'], ['MULTIPLY', t('Multiply', '곱하기'), 'close'], ['RESET', t('Reset', '초기화'), 'reset']].map(([mode, label, icon]) => item('mesh.normals_tools', { mode }, label, { icon }))),
    item('mesh.normals_set'), item('mesh.normals_rotate'), item('mesh.normals_point_cursor'), null,
    sub(t('Select by Strength', '강도로 선택'), 'tool-select', ['WEAK', 'MEDIUM', 'STRONG'].map((s) => item('mesh.mod_weighted_strength', { set: false, face_strength: s }, enumName(s)))), sub(t('Set Strength', '강도 지정'), 'mod-normal', ['WEAK', 'MEDIUM', 'STRONG'].map((s) => item('mesh.mod_weighted_strength', { set: true, face_strength: s }, enumName(s)))), null,
    item('mesh.normals_custom_set'), item('mesh.customdata_custom_splitnormals_add'), item('mesh.customdata_custom_splitnormals_clear'), item('mesh.normals_reset'),
  ];
  const cleanItems = () => [item('mesh.delete_loose'), null, item('mesh.decimate', { ratio: 0.5 }), item('mesh.dissolve_degenerate'), item('mesh.dissolve_limited'), item('mesh.face_make_planar'), item('mesh.vert_connect_nonplanar'), item('mesh.vert_connect_concave'), item('mesh.remove_doubles'), item('mesh.fill_holes')];
  const uvItems = () => [item('uv.unwrap'), { label: t('Unwrap When Seams Change', '씸이 바뀌면 바로 펼치기'), icon: 'seam', checked: Boolean(app.doc.liveUnwrap), testid: 'menu-seams-unwrap', onClick: () => { app.op('uv.editor_settings', { live_seams: !app.doc.liveUnwrap }); } }, item('uv.smart_project'), item('uv.lightmap_pack'), item('uv.follow_active_quads'), null, item('uv.cube_project'), item('uv.cylinder_project'), item('uv.sphere_project'), null,
    item('uv.project_from_view', { view: viewNow() }, undefined, { icon: 'uv-project' }), item('uv.project_from_view', { view: viewNow(), scale_to_bounds: true }, t('Project from View (Bounds)', '뷰에서 투영 (범위에 맞춤)'), { icon: 'uv-project' }), null,
    item('mesh.uvs_rotate'), item('mesh.uvs_reverse'), item('mesh.faces_mirror_uv'), item('uv.reset')];
  const sortItems = () => [...['VIEW_ZAXIS', 'VIEW_XAXIS', 'CURSOR_DISTANCE', 'MATERIAL', 'SELECTED', 'RANDOMIZE', 'REVERSE'].map((type) => item('mesh.sort_elements', { type, elements: [modeOf(object().data).toUpperCase()] }, enumName(type)))];
  const dataItems = () => [
    item('mesh.attribute_set'), ...(colorsOf(object()).length ? [item('mesh.colors_rotate'), item('mesh.colors_reverse')] : []), null, item('mesh.uv_texture_add'), item('mesh.uv_texture_remove'), null,
    item('mesh.customdata_skin_add'), item('mesh.customdata_skin_clear'), item('mesh.customdata_mask_clear'),
  ];
  const showItems = () => [item('mesh.reveal'), item('mesh.hide'), item('mesh.hide', { unselected: true }, t('Hide Unselected', '선택하지 않은 것 숨기기'), { icon: 'eye-off' })];
  const skinItems = () => (object().modifiers.some((m) => m.type === 'SKIN') ? [sub(t('Skin', '스킨'), 'mod-skin', [view.algoItem('transform.skin_resize'), null, view.algoItem('mesh.skin_loose_mark_clear', { action: 'MARK' }, t('Mark Loose', '느슨하게 표시')), view.algoItem('mesh.skin_loose_mark_clear', { action: 'CLEAR' }, t('Clear Loose', '느슨함 해제')), null, view.algoItem('mesh.skin_root_mark'), view.algoItem('mesh.skin_radii_equalize')])] : []);
  const cutItems = () => [
    item('mesh.knife_tool', undefined, undefined, { run: () => tools.knife.start() }), { ...item('mesh.knife_tool', undefined, t('Knife, Selected Faces Only', '나이프 (선택한 면만)'), { run: () => tools.knife.start({ onlySelected: true }) }), shortcut: 'Shift+K' }, item('mesh.knife_project', { view: viewNow() }), item('mesh.bisect'), null, item('mesh.intersect'), sub(t('Intersect (Boolean)', '교차 (불리언)'), 'mod-boolean', booleans()),
  ].map((x) => x && (x.op === 'mesh.knife_tool' ? { ...x, shortcut: x.shortcut ?? 'K' } : x));
  const separateItems = () => [item('mesh.separate', { type: 'SELECTED' }, t('Selection', '선택한 것')), item('mesh.separate', { type: 'MATERIAL' }, t('By Material', '재질마다'), { icon: 'material' }), item('mesh.separate', { type: 'LOOSE' }, t('By Loose Parts', '떨어진 조각마다'), { icon: 'select-linked' })];
  const menu = () => [
    transform(), sub(t('Extrude', '돌출'), 'tool-extrude', extrudeItems(), 'menu-extrude'), sub(t('Cut', '자르기'), 'tool-knife', cutItems(), 'menu-cut'), sub(t('Split', '나누기'), 'mesh-split', splitItems()), item('mesh.duplicate'), item('mesh.inset'), item('mesh.bevel'),
    null,
    sub(t('Vertex', '꼭짓점'), 'mesh-vertex', vertexItems()), sub(t('Edge', '엣지'), 'mesh-edge', edgeItems()), sub(t('Face', '면'), 'mesh-face', faceItems()), sub(t('Normals', '노멀'), 'mesh-normal', normalItems(), 'menu-normals'), sub(t('UV', 'UV'), 'ed-uv', uvItems(), 'menu-mesh-uv'),
    null,
    sub(t('Symmetry', '대칭'), 'symmetry', [item('mesh.symmetrize'), item('mesh.symmetry_snap')]), sub(t('Clean Up', '정리'), 'mesh-dissolve', cleanItems(), 'menu-cleanup'), sub(t('Sort Elements', '요소 정렬'), 'sort', sortItems()), sub(t('Data', '데이터'), 'attribute', dataItems()), ...skinItems(),
    { label: t('Poly Build', '폴리 빌드'), icon: 'tool-polybuild', testid: 'menu-polybuild', checked: view.tool.name === 'polybuild', onClick: () => tools.use('polybuild') },
    null,
    sub(t('Show/Hide', '보이기·숨기기'), 'eye', showItems()), sub(t('Separate', '분리'), 'mesh-split', separateItems(), 'menu-separate'), sub(t('Merge', '병합'), 'merge', mergeItems()), sub(t('Delete', '삭제'), 'delete', deleteItems()),
  ];
  /** Only what the kind of element and what is selected of it can take. */
  const context = () => {
    const mesh = object().data;
    const mode = modeOf(mesh);
    const some = selectionOf(mesh).length;
    if (!some) return [item('mesh.select_all', { action: 'SELECT' }), ...(hasHidden(mesh) ? [item('mesh.reveal')] : []), null, item('mesh.knife_tool', undefined, undefined, { run: () => tools.knife.start() }), item('mesh.loopcut', undefined, undefined, { run: () => view.loopCut() }), null, item('uv.smart_project')];
    const own = {
      vert: () => [item('mesh.extrude_vertices_move', undefined, undefined, { run: extrudes.verts }), item('mesh.bevel', { affect: 'VERTICES' }, t('Bevel Vertices', '꼭짓점 베벨')), null, ...(some > 1 ? [item('mesh.edge_face_add'), item('mesh.vert_connect_path'), item('mesh.vert_connect')] : []), item('mesh.rip_move', undefined, undefined, { run: () => ripAt({}) }), item('mesh.rip_edge_move', undefined, undefined, { run: () => ripAt({}, 'mesh.rip_edge_move') }), null, item('mesh.vertices_smooth'), ...(some > 1 ? [sub(t('Merge', '병합'), 'merge', mergeItems())] : []), sub(t('Vertex Groups', '꼭짓점 그룹'), 'mod-weight', view.objects.groupItems()), sub(t('Hooks', '훅'), 'mod-hook', view.objects.hookItems())],
      edge: () => [item('mesh.extrude_edges_move', undefined, undefined, { run: extrudes.edges }), item('mesh.bevel', { affect: 'EDGES' }, t('Bevel Edges', '엣지 베벨')), ...(some > 1 ? [item('mesh.bridge_edge_loops'), item('mesh.edge_face_add'), item('mesh.fill_grid')] : []), null, item('mesh.subdivide'), item('mesh.subdivide_edgering'), item('mesh.edge_slide'), item('mesh.offset_edge_loops_slide', undefined, undefined, { run: () => tools.slideFactor('mesh.offset_edge_loops_slide', t('Offset Edge Slide', '엣지 루프 띄워 밀기')) }), item('mesh.edge_rotate'), item('mesh.edge_split'), null, item('mesh.mark_seam'), item('mesh.mark_seam', { clear: true }, t('Clear Seam', '심 지우기')), item('mesh.mark_sharp'), item('mesh.mark_sharp', { clear: true }, t('Clear Sharp', '샤프 지우기')), item('mesh.crease')],
      face: () => [...extrudeItems().slice(0, 4), item('mesh.inset'), item('mesh.poke'), null, item('mesh.subdivide'), item('mesh.quads_convert_to_tris'), item('mesh.tris_convert_to_quads'), ...(some > 1 ? [item('mesh.bridge_edge_loops')] : []), null, item('mesh.faces_shade_smooth'), item('mesh.faces_shade_flat'), item('mesh.flip_normals'), null, item('mesh.duplicate'), item('mesh.split'), item('mesh.separate')],
    }[mode]();
    return [...own, null, sub(t('UV', 'UV'), 'ed-uv', uvItems()), item('mesh.hide'), item('mesh.dissolve_mode'), { ...item('mesh.delete', { type: mode.toUpperCase() }, t('Delete', '삭제')), icon: 'delete' }];
  };
  const similarItems = () => SIMILAR[modeOf(object().data)].map((type) => item('mesh.select_similar', { type }, enumName(type), { icon: 'select-similar' })).concat(modeOf(object().data) === 'face' ? [null, item('mesh.select_similar_region')] : []);
  const select = () => {
    const mesh = object().data;
    const mode = modeOf(mesh);
    const trait = [item('mesh.select_non_manifold'), item('mesh.select_loose'), item('mesh.select_interior_faces'), item('mesh.select_face_by_sides'), item('mesh.select_by_pole_count'), item('mesh.select_ungrouped'), item('mesh.select_by_attribute')];
    return [
      item('mesh.select_all', { action: 'SELECT' }, undefined, { icon: 'select-all' }), item('mesh.select_all', { action: 'DESELECT' }, t('Select None', '선택 해제'), { icon: 'select-none' }), item('mesh.select_all', { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert' }), null,
      item('mesh.select_random'), item('mesh.select_nth'), item('mesh.edges_select_sharp'), sub(t('Similar', '비슷한 것'), 'select-similar', similarItems(), 'menu-similar'), sub(t('By Trait', '특징으로'), 'tool-select', trait), null,
      sub(t('More/Less', '더·덜'), 'select-more', [item('mesh.select_more'), item('mesh.select_less'), null, item('mesh.select_next_item'), item('mesh.select_prev_item')]),
      sub(t('Loops', '루프'), 'mesh-loop', [item('mesh.loop_multi_select', undefined, t('Edge Loops', '엣지 루프')), item('mesh.loop_multi_select', { ring: true }, t('Edge Rings', '엣지 링'), { icon: 'mesh-ring' }), null, item('mesh.loop_to_region'), item('mesh.region_to_loop')], 'menu-loops'),
      sub(t('Linked', '연결된 것'), 'select-linked', [item('mesh.select_linked'), item('mesh.shortest_path_select'), item('mesh.faces_select_linked_flat')]),
      sub(t('Side of Active', '활성 요소 쪽'), 'align', ['X', 'Y', 'Z'].flatMap((axis) => ['POS', 'NEG'].map((sign) => item('mesh.select_axis', { axis, sign, view: viewNow() }, `${sign === 'POS' ? '+' : '−'}${axis}`)))),
      item('mesh.select_mirror'), ...(mode === 'face' ? [sub(t('Face Strength', '면 강도'), 'mod-normal', ['WEAK', 'MEDIUM', 'STRONG'].map((s) => item('mesh.mod_weighted_strength', { set: false, face_strength: s }, enumName(s))))] : []),
    ];
  };

  // ─────────────── keys
  const go = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
  const onKey = (e, key) => {
    serve();
    const obj = object();
    if (!obj) return false;
    const mesh = obj.data;
    const held = `${e.ctrlKey || e.metaKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}`;
    const ask = (items) => { const p = view.rootPoint(); openMenu(items, p.x, p.y); return true; };
    if (e.code === 'NumpadAdd' || e.code === 'NumpadSubtract') { const more = e.code === 'NumpadAdd'; if (held === 'C') return go(more ? 'mesh.select_more' : 'mesh.select_less'); if (held === 'CS') return go(more ? 'mesh.select_next_item' : 'mesh.select_prev_item'); return false; }
    // With Alt some systems type another letter; the place of the key says which it is.
    const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1].toLowerCase() ?? key;
    if (tools.onKey(e, letter, held)) return true;
    switch (`${held}+${letter}`) {
      case '+h': return go('mesh.hide');
      case 'S+h': return go('mesh.hide', { unselected: true });
      case 'A+h': return go('mesh.reveal');
      case '+l': case 'S+l': { const m = view.mouse(); const hit = pick(obj, m.x, m.y); if (hit) app.op('mesh.select_linked_pick', { index: numberOf(mesh, hit), deselect: e.shiftKey }); return true; }
      case 'S+g': return ask(similarItems());
      case '+y': return go('mesh.split');
      case '+v': ripAt({}); return true;
      case 'A+v': ripAt({ use_fill: true }); return true;
      case 'A+d': ripAt({}, 'mesh.rip_edge_move'); return true;
      case '+j': return go('mesh.vert_connect_path');
      case 'C+x': return go('mesh.dissolve_mode');
      case 'C+t': return go('mesh.quads_convert_to_tris');
      case 'A+j': return go('mesh.tris_convert_to_quads');
      case 'SA+f': return go('mesh.beautify_fill');
      case 'A+e': return ask(extrudeItems());
      case 'A+m': return ask(splitItems());
      case 'A+n': return ask(normalItems());
      case '+m': return ask(mergeItems());
      case 'C+v': return ask(vertexItems());
      case 'C+e': return ask(edgeItems());
      case 'C+f': return ask(faceItems());
      case 'CS+r': tools.slideFactor('mesh.offset_edge_loops_slide', t('Offset Edge Slide', '엣지 루프 띄워 밀기')); return true;
      case 'CS+m': return go('mesh.select_mirror');
      case 'A+l': return go('mesh.point_normals', { target_location: [...app.doc.cursor] });
      case '+x': case '+Delete': return ask(deleteItems());
      default: return false;
    }
  };

  return {
    cage, pick, applyPick, isOn, click, region, menu, context, select, onKey, viewNow, tools,
    active: () => Boolean(object()),
    cubeItem: () => ({ label: t('Cube in a Box (draw)', '상자 그려 큐브 만들기'), icon: 'prim-cube', op: 'mesh.primitive_cube_add_gizmo', testid: 'add-cube-draw', onClick: () => tools.use('addcube') }),
    dispose() { if (app.ctx.view === viewNow) app.ctx.view = undefined; tools.dispose(); for (const m of Object.values(ACTIVE)) m.dispose(); },
  };
}
