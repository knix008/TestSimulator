// The 3D viewport: navigation, shading, selection, modal transforms, edit-mode tools, sculpt and paint strokes.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GEOMETRY_TYPES, activeObject, cameraData, evaluatedMesh, getObject, isVisible, rotationFromQuat, rotationQuat, selectedObjects, worldBounds, worldMatrix } from '../../core/doc.js';
import { edgeMap, faceNormal, selVSet, triangulateIndices, v3, selectionCenter } from '../../core/mesh.js';
import { orbitCenter } from '../../core/orbit.js';
import { allOps, getOp, touch } from '../../core/ops.js';
import { PROPORTIONAL_FALLOFFS, proportionalWeights } from '../../core/meshops.js';
import { createPaintUi } from '../paintui.js';
import { sessionTool } from '../sessiontool.js';
import { onionFrames } from '../../core/scenes.js';
import { NAVIGATION, clickRole, combine, createAxisLock, dragAction, emptyDragAction, nearAxisView, objectDragAction, insideLasso, option, toolDragAction, wheelAction } from '../../core/mouse.js';
import { MODIFIERS } from '../../core/modifiers.js';
import { h, replace, svg } from '../dom.js';
import { icon } from '../icons.js';
import { enumName, nameOf, t } from '../i18n.js';
import { menuTitle, openMenu, openMenuBelow } from '../menus.js';
import { COLORS, SceneSync } from '../sync.js';
import { RealtimeRenderer, realtimeWanted } from '../realtime.js';
import { ViewLook, keepColours, lookFor } from '../viewlook.js';
import { ViewRender, viewSettings } from '../viewrender.js';
import { CameraView } from '../cameraview.js';
import { setLens } from '../lens3.js';
import { createGizmoView } from '../gizmoview.js';
import { createViewTransform } from '../viewtransform.js';
import { edgesTouch } from '../regionpick.js';
import { createViewNav } from '../viewnav.js';
import { createAssetShelf } from '../assetshelf.js';
import { objectAssetItems } from '../assetui.js';
import { foldHeader } from '../viewheader.js';
import { createEndless } from '../endless.js';
import { createWheel } from '../viewwheel.js';
import { movePointer } from '../../platform/native.js';
import { createVertDrag } from '../vertdrag.js';
import { DepthPictures, meshSeen } from '../meshseen.js';
import { createViewMenus } from '../viewmenus.js';
import { toolMenu } from '../treeui.js';
import { numField, panel, row, select, toggle, vecField, button, sideHead } from '../widgets.js';
import { openQuadRemesh, runAlgo } from '../meshalgoui.js';
import { propsForm } from '../opform.js';
import { addonMenuEntries, addonPanelSections } from '../addonui.js';
import { addonMenuItems } from '../../core/addons.js';
import { selectShapes } from '../mouseprefs.js';
import { HAIR_BRUSHES } from '../../core/hairedit.js';
import { numberedCollections } from '../../core/sceneops.js';
import { underSky } from '../../core/layerparts.js';
import { isSelectable } from '../../core/viewlayers.js';
import { ViewEffects } from '../effectsgl.js';
import { withoutDrawings } from '../effectspass.js';
import { hasBlends } from '../../core/gpencilblend.js';
import { objectMenus } from '../objectmenus.js';
import { editVoxelSize } from '../voxelsize.js';
import { hairBrush, hairBrushPanel, hairStroke } from '../physicsui.js';
import { createPointsUi, isPointType } from '../curvesui.js';
import { createBonesUi } from '../bonesui.js';
import { bonePanels } from '../bonepanels.js';
import { createMeshUi } from '../meshui.js';
import { createParticleUi } from '../particleui.js';
import { createPhysicsMenus } from '../physicstools.js';
import { createSelectionMenu } from '../selectionmenu.js';

const DEG = Math.PI / 180;
const MODE_ICON = { OBJECT: 'object', EDIT: 'mesh', SCULPT: 'tool-brush', VERTEX_PAINT: 'tool-brush', WEIGHT_PAINT: 'tool-brush', TEXTURE_PAINT: 'tool-brush', POSE: 'armature', PAINT_GPENCIL: 'gpencil', SCULPT_GPENCIL: 'gp-smooth', VERTEX_GPENCIL: 'vertex-paint', WEIGHT_GPENCIL: 'mod-weight', PARTICLE_EDIT: 'particles', SCULPT_CURVES: 'hair' };
const SHADINGS = [['WIRE', 'wire', 'Wireframe', '와이어프레임'], ['SOLID', 'solid', 'Solid', '솔리드'], ['MATERIAL', 'shaded', 'Material Preview', '재질 미리보기'], ['RENDERED', 'rendered', 'Rendered', '렌더']];

/** Tool choice survives switching workspaces. */
export { sessionTool };

export function createView3D(app, el, area) {
  const state = area.state ??= { shading: area.shading ?? 'SOLID', xray: false, grid: app.settings.viewGrid !== false, sidebar: false, toolbar: true, stats: false, wire: false, target: [0, 0, 0.5], dist: 18, yaw: 18, pitch: 22, roll: 0, persp: true, camView: false };
  const root = h('div', { className: 'view3d', dataset: { testid: 'view3d' } });
  const canvas = h('canvas', { className: 'gl', tabIndex: 0, dataset: { testid: 'gl-canvas' } });
  root.append(canvas);
  el.append(root);

  let renderer;
  let failed = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  } catch (error) {
    failed = String(error?.message ?? error);
    root.append(h('div', { className: 'empty-note', dataset: { testid: 'webgl-error' } }, t(`3D drawing is not available: ${failed}`, `3D 표시를 사용할 수 없습니다: ${failed}`)));
    return { dispose() { root.remove(); }, update() {}, header(hdr) { hdr.append(); }, onKey: () => false };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const look = new ViewLook(renderer);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.debug.checkShaderErrors = false;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const sync = new SceneSync();
  const scene = sync.scene;
  const persp = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 5000);
  persp.up.set(0, 0, 1);
  ortho.up.set(0, 0, 1);
  let camera = persp;

  // Studio light for Solid; environment for Material Preview.
  const studio = new THREE.Group();
  const head = new THREE.DirectionalLight(0xffffff, 1.4);
  const fill = new THREE.DirectionalLight(0xffffff, 0.55);
  const amb = new THREE.HemisphereLight(0xffffff, 0x444444, 0.9);
  studio.add(head, fill, amb, head.target, fill.target);
  scene.add(studio);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let environment = null;
  const envMap = () => (environment ??= pmrem.fromScene(new RoomEnvironment(), 0.04).texture);

  // ── Overlays: grid, axes, 3D cursor, origins, edit cage
  // What the right button's press turned out to be ('menu', 'cursor', 'select', 'dragged'), for the menu event that comes with it.
  let rightRole = null;
  const overlays = new THREE.Group();
  scene.add(overlays);
  // The grid is five by five: every fifth line is a major one. Its spacing goes by powers of five with the view, so a cell keeps a
  // useful size on screen at any zoom, and it follows the view's centre. Lines are cut into one-cell pieces: a single line running
  // past the camera can vanish whole when a driver clips it.
  // It is drawn first and takes no part in depth, so it is always behind the shapes and never fights with a floor. It fades with
  // distance: far away, lines closer together than the pixels would only make noise. Looking straight along an axis it stands
  // across the view, since a floor seen edge-on would be one line.
  const gridMaterial = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false });
  const grid = new THREE.Group();
  overlays.add(grid);
  const GRID_CELLS = 80;
  let gridKey = '';
  let gridSpacing = 1;
  let gridPlane = 'XY';
  let gridStyle = { bg: '#3b3b3b', text: '#dcdcdc' };
  const axisPlane = () => {
    if (state.camView || Math.abs(state.pitch) >= 0.5) return 'XY';
    const turn = state.yaw / 90;
    if (Math.abs(turn - Math.round(turn)) > 0.006) return 'XY';
    return Math.abs(Math.round(turn)) % 2 === 0 ? 'XZ' : 'YZ';
  };
  const updateGrid = () => {
    const level = Math.floor(Math.log(Math.max(state.dist, 1e-3) / 4) / Math.log(5));
    const s = 5 ** level;
    const plane = axisPlane();
    const [uAt, vAt] = { XY: [0, 1], XZ: [0, 2], YZ: [1, 2] }[plane];
    // On major lines, so that the pattern does not shift under the eye as the centre moves.
    const cu = Math.round(state.target[uAt] / (5 * s)) * 5;
    const cv = Math.round(state.target[vAt] / (5 * s)) * 5;
    const key = `${level},${plane},${cu},${cv},${gridStyle.bg},${gridStyle.text}`;
    if (key === gridKey) return;
    gridKey = key;
    gridSpacing = s;
    gridPlane = plane;
    for (const child of [...grid.children]) { child.geometry.dispose(); grid.remove(child); }
    const bg = new THREE.Color(gridStyle.bg);
    const ink = new THREE.Color(gridStyle.text);
    const minorColor = bg.clone().lerp(ink, 0.2);
    const majorColor = bg.clone().lerp(ink, 0.42);
    const AXIS = { X: new THREE.Color(0xd0505f), Y: new THREE.Color(0x7fb034), Z: new THREE.Color(0x4f86d6) };
    const [uAxis, vAxis] = [AXIS[plane[0]], AXIS[plane[1]]];
    const n = GRID_CELLS;
    const buckets = { minor: [[], []], major: [[], []], axis: [[], []] };
    const c = new THREE.Color();
    const put = (bucket, color, reach, u, v) => {
      const p = [0, 0, 0];
      p[uAt] = u * s;
      p[vAt] = v * s;
      buckets[bucket][0].push(p[0], p[1], p[2]);
      const k = Math.hypot(u - cu, v - cv) / (n * reach);
      const fade = Math.max(0, 1 - k * k);
      c.copy(bg).lerp(color, fade);
      buckets[bucket][1].push(c.r, c.g, c.b);
    };
    const segment = (index, axisColor, u0, v0, u1, v1) => {
      const [bucket, color, reach] = index === 0 ? ['axis', axisColor, 1.2] : index % 5 === 0 ? ['major', majorColor, 1] : ['minor', minorColor, 0.55];
      put(bucket, color, reach, u0, v0);
      put(bucket, color, reach, u1, v1);
    };
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j < n; j++) {
        segment(cu + i, vAxis, cu + i, cv + j, cu + i, cv + j + 1);
        segment(cv + i, uAxis, cu + j, cv + i, cu + j + 1, cv + i);
      }
    }
    // Minor first, so that the heavier lines lie on top.
    const positions = [...buckets.minor[0], ...buckets.major[0], ...buckets.axis[0]];
    const colors = [...buckets.minor[1], ...buckets.major[1], ...buckets.axis[1]];
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)).setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const lines = new THREE.LineSegments(geometry, gridMaterial);
    lines.renderOrder = -1000;
    lines.frustumCulled = false;
    grid.add(lines);
  };
  const cursor3d = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute((() => {
    const out = [];
    for (let i = 0; i < 24; i++) { const [a, b] = [(i / 24) * Math.PI * 2, ((i + 1) / 24) * Math.PI * 2]; out.push(Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0, Math.cos(b) * 0.15, Math.sin(b) * 0.15, 0); }
    out.push(-0.3, 0, 0, -0.17, 0, 0, 0.17, 0, 0, 0.3, 0, 0, 0, -0.3, 0, 0, -0.17, 0, 0, 0.17, 0, 0, 0.3, 0);
    return out;
  })(), 3)), new THREE.LineBasicMaterial({ color: 0xff4040, depthTest: false, transparent: true }));
  cursor3d.renderOrder = 10;
  overlays.add(cursor3d);
  const originsGeo = new THREE.BufferGeometry();
  const origins = new THREE.Points(originsGeo, new THREE.PointsMaterial({ color: COLORS.active, size: 6, sizeAttenuation: false, depthTest: false, transparent: true }));
  origins.renderOrder = 11;
  overlays.add(origins);

  const cage = new THREE.Group();
  cage.matrixAutoUpdate = false;
  scene.add(cage);
  const cageMats = {
    edge: new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.85 }),
    edgeSel: new THREE.LineBasicMaterial({ color: COLORS.editSel }),
    vert: new THREE.PointsMaterial({ color: 0x000000, size: 4, sizeAttenuation: false }),
    vertSel: new THREE.PointsMaterial({ color: COLORS.editSel, size: 5, sizeAttenuation: false }),
    face: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }),
    faceSel: new THREE.MeshBasicMaterial({ color: COLORS.editFace, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }),
  };
  cageMats.seam = new THREE.LineBasicMaterial({ color: 0xe04040, depthTest: cageMats.edge.depthTest });
  cageMats.sharp = new THREE.LineBasicMaterial({ color: 0x28c8d8, depthTest: cageMats.edge.depthTest });
  cageMats.crease = new THREE.LineBasicMaterial({ color: 0xd040c0, depthTest: cageMats.edge.depthTest });
  /** Editing anything made of points or letters, and sculpting hair: curvesui.js. */
  const points = createPointsUi(app, {
    root, canvas, scene, state, tool: sessionTool, project: (p) => project(p), plane: (x, y, through) => planePoint(x, y, through), pixel: (p) => pixelAt(p), eye: (p) => hairView.eye(p), ray: (x, y) => castAt(x, y).ray.clone(), camera: () => camera, mouse: () => mouse, redraw: () => redraw(), refresh: () => update(), buildCage: () => buildCage(),
    hitScene: (x, y) => { castAt(x, y); const hit = raycaster.intersectObjects(sync.pickables().filter((m) => m.isMesh), false)[0]; return hit && { point: hit.point, normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld) }; },
    startModal: (...args) => startModal(...args), opItem: (...args) => opItem(...args), openMenuAt: (items) => openMenu(items, rootPoint().x, rootPoint().y), toggleProportional: () => toggleProportional(), eatMenu: () => { rightRole = 'dragged'; }, isActive: () => Boolean(root.closest('.area')?.classList.contains('active-area')),
  });
  /** The hair of Particle Edit: particleui.js. */
  const strands = createParticleUi(app, {
    state, project: (p) => project(p), eye: (p) => hairView.eye(p), mouse: () => mouse, opItem: (...args) => opItem(...args), openMenuAt: (items) => openMenu(items, rootPoint().x, rootPoint().y), startModal: (...args) => startModal(...args),
    startBox: () => startBoxOnce(), startCircle: () => startCircle(), toggleProportional: () => toggleProportional(),
  });
  /** Editing a mesh: meshui.js. */
  const meshes = createMeshUi(app, {
    root, canvas, tool: sessionTool, project: (p) => project(p), cast: (x, y) => castAt(x, y), camera: () => camera, mouse: () => mouse, size: () => size(), pixel: (p) => perPixel(p), plane: (x, y, through) => planePoint(x, y, through),
    frame: () => frameShare, redraw: () => redraw(), startModal: (...args) => startModal(...args), opItem: (...args) => opItem(...args), algoItem: (...args) => algoItem(...args), extrude: () => extrudeModal(), loopCut: () => loopCutAtMouse(), get objects() { return objects; },
    worldVerts: (obj) => worldVerts(obj), seen: (obj) => seen(obj), rootPoint: () => rootPoint(), eatMenu: () => { rightRole = 'dragged'; },
    middle: () => { const obj = activeObject(app.doc); return (app.doc.mode === 'EDIT' && obj?.type === 'MESH' ? new THREE.Vector3(...(selectionCenter(obj.data) ?? [0, 0, 0])).applyMatrix4(worldMatrix(app.doc, obj)) : new THREE.Vector3(...app.doc.cursor)).toArray(); },
    hitScene: (x, y) => { castAt(x, y); const hit = raycaster.intersectObjects(sync.pickables().filter((m) => m.isMesh), false)[0]; return hit && { point: hit.point, normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld) }; },
  });
  /** Bones, in Edit Mode and Pose Mode: bonesui.js. */
  const boneSide = bonePanels(app);
  const bones = createBonesUi(app, {
    state, project: (p) => project(p), camera: () => camera, pixel: (p) => pixelAt(p), plane: (x, y, through) => planePoint(x, y, through), mouse: () => mouse, redraw: () => redraw(), opItem: (...args) => opItem(...args), openMenuAt: (items) => openMenu(items, rootPoint().x, rootPoint().y),
    startModal: (...args) => startModal(...args), startBox: () => startBoxOnce(), startCircle: () => startCircle(), eatMenu: () => { rightRole = 'dragged'; },
  });
  /** Sculpting and painting: paintui.js. */
  const paint = createPaintUi(app, {
    root, canvas, state, camera: () => camera, size: () => size(), mouse: () => mouse, redraw: () => redraw(), draw: () => draw(), grab: (w, height) => grab(w, height), opItem: (...args) => opItem(...args),
    openMenuAt: (items) => openMenu(items, rootPoint().x, rootPoint().y), eatMenu: () => { rightRole = 'dragged'; }, voxel: () => startVoxelSize(),
  });
  const clearCage = () => {
    for (const c of [...cage.children]) { cage.remove(c); c.geometry?.dispose(); }
  };
  /** Vertices that are dragged take their drawing along (vertdrag.js); it is made anew when something else has changed. */
  const vertDrag = createVertDrag();
  const depths = new DepthPictures(renderer);
  let caged = null;
  const cageOf = (obj) => { const m = obj.data; return { m, rev: app.doc._rev, parts: [m.faces, m.selV, m.selE, m.selF, m.selMode, m.hideV, m.hideF, m.hideE, m.marks, m.active], sizes: [m.verts.length, m.faces.length, m.selV?.length, m.selE?.length, m.selF?.length] }; };
  const sameCage = (a, b) => Boolean(a) && a.m === b.m && a.parts.every((x, i) => x === b.parts[i]) && a.sizes.every((x, i) => x === b.sizes[i]);
  const editedMesh = () => { const obj = activeObject(app.doc); return app.doc.mode === 'EDIT' && obj?.type === 'MESH' && meshes.active() ? obj : null; };
  /** Before the scene is brought up to date: does the surface of the edited mesh follow the drag by itself? */
  const followVerts = () => {
    const obj = editedMesh();
    const item = obj && sync.items.get(obj.id);
    sync.heldId = null;
    if (!item) return;
    const dragged = transforms.modal() && caged && sameCage(caged, cageOf(obj));
    if (dragged && vertDrag.step(obj, item)) sync.heldId = obj.id;
    else if (vertDrag.active && vertDrag.finish(obj, item)) sync.adopt(app.doc, obj);
  };
  const buildCage = () => {
    const obj = editedMesh();
    const now = obj && cageOf(obj);
    if (now && sameCage(caged, now) && (caged.rev === now.rev || sync.heldId === obj.id)) {
      if (sync.heldId === obj.id) { vertDrag.moveCage(cage); caged.rev = now.rev; }
      cage.matrix.copy(worldMatrix(app.doc, obj));
      cage.matrixWorldNeedsUpdate = true;
      return;
    }
    caged = now;
    clearCage();
    if (strands.cage(cage) || bones.cage(cage) || points.cage(cage, cageMats)) return;
    meshes.cage(cage, cageMats);
  };

  // ── Transform gizmo
  const perPixel = (p) => { const k = 2 / (camera.projectionMatrix.elements[5] * size().h); return camera.isPerspectiveCamera ? Math.max(1e-6, -new THREE.Vector3(...p).applyMatrix4(camera.matrixWorldInverse).z) * k : k; };
  /** Moving, turning, sizing and every other transform, by key and by handle: viewtransform.js. */
  const transforms = createViewTransform(app, {
    root, canvas, scene, state, tool: sessionTool, camera: () => camera, project: (p) => project(p), plane: (x, y, through) => planePoint(x, y, through), ray: (x, y) => castAt(x, y).ray.clone(), size: () => size(), mouse: () => mouse, pixel: perPixel, click: (p, e) => clickSelect(p, e.ctrlKey || e.metaKey ? 'sub' : e.shiftKey ? 'toggle' : 'set', e.timeStamp),
    world: (p) => new THREE.Vector3(...p).applyMatrix4(worldMatrix(app.doc, activeObject(app.doc))).toArray(), snapPoint: (target, x) => snapPoint(target, x), redraw: () => redraw(), strands: (pivot) => strands.beginXform(pivot),
    anySelected: () => { const { doc } = app; if (bones.active()) return bones.anySelected(); if (doc.mode !== 'EDIT') return doc.selected.length > 0; return points.anySelected() ?? (activeObject(doc)?.type !== 'MESH' || activeObject(doc).data.selV.length > 0); },
  });
  /** Looking about, locks, gestures over the view, local view, clipping, regions, rulers: viewnav.js; its menus and keys: viewmenus.js. */
  const nav = createViewNav(app, {
    quadPlanes: () => app.quads?.planes(area) ?? [], root, canvas, state, transforms, camera: () => camera, size: () => size(), mouse: () => mouse, project: (p) => project(p), plane: (x, y, through) => planePoint(x, y, through), ray: (x, y) => castAt(x, y).ray.clone(), redraw: (why) => redraw(why), update: () => update(), updateCamera: () => updateCamera(),
    glide: (change) => glide(change), leaveCamera: () => leaveCamera(), viewDrag: (...args) => viewDrag(...args), orbitPivot: (p) => orbitPivot(p), zoomBy: (k, p) => zoomBy(k, p), regionSelect: (within, how) => regionSelect(within, how), click: (p, how) => clickSelect(p, how, performance.now()), frameSelected: () => frameSelected(),
    pickObjects: (x, y) => pickObjects(x, y), frameShare: () => { updateCamera(); return frameShare; }, gridSpacing: () => gridSpacing, snapPoint: (target) => snapPoint(target, { kind: 'none', list: [] }), hitScene: (x, y) => { castAt(x, y); return surfaceHit(); }, castFrom: (from, way) => { raycaster.set(new THREE.Vector3(...from), new THREE.Vector3(...way)); return surfaceHit()?.point ?? null; },
    modes: () => MODES().map((mode) => ({ label: enumName(mode), icon: MODE_ICON[mode], checked: app.doc.mode === mode, testid: `mode-${mode}`, onClick: () => app.op('object.mode_set', { mode }) })), pickBone: (i, how) => bones.pickBone?.(i, how),
  });
  const treeGizmos = createGizmoView(app, {
    root, canvas, redraw: () => redraw(), focus: () => { canvas.focus({ preventScroll: true }); app.setActiveArea(area); }, project: (p) => project(p), size: () => app.settings.gizmoSize ?? 80, busy: () => Boolean(transforms.modal()) || state.treeGizmos === false,
    ray: (x, y) => { const r = castAt(x, y).ray; return { from: r.origin.toArray(), look: r.direction.toArray() }; }, perPixel,
  });

  // ── Motion paths and onion ghosts
  const pathGroup = new THREE.Group();
  scene.add(pathGroup);
  const pathLine = new THREE.LineBasicMaterial({ color: 0x4fd0c0 });
  const pathDots = new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false });
  const pathNow = new THREE.PointsMaterial({ color: 0xef8b3c, size: 7, sizeAttenuation: false });
  let pathKey = '';
  const updatePaths = (doc) => {
    const list = doc.objects.flatMap((o) => [
      ...(o.motionPath ? [{ o, path: o.motionPath, id: o.id }] : []),
      ...(o.type === 'ARMATURE' ? o.data.bones.filter((b) => b.motionPath).map((b) => ({ o: null, path: b.motionPath, id: `${o.id}:${b.name}` })) : []),
    ]);
    const key = JSON.stringify([doc._rev ?? 0, doc.frame, list.map((x) => x.id)]);
    if (key === pathKey) return;
    pathKey = key;
    for (const c of [...pathGroup.children]) { pathGroup.remove(c); c.geometry?.dispose?.(); if (c.userData.own) c.material?.dispose?.(); }
    for (const { o, path } of list) {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(path.points.flat(), 3));
      pathGroup.add(new THREE.Line(geometry, pathLine), new THREE.Points(geometry.clone(), pathDots));
      const i = Math.round((doc.frame - path.start) / path.step);
      if (i >= 0 && i < path.points.length) pathGroup.add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(path.points[i], 3)), pathNow));
      const shape = o?.onion && sync.items.get(o.id)?.mesh?.geometry;
      if (!shape) continue;
      for (const ghost of onionFrames(path, doc.frame, o.onion)) {
        const m = new THREE.Mesh(shape.clone(), new THREE.MeshBasicMaterial({ color: ghost.frame < doc.frame ? 0x5aa9ff : 0x7cdc7c, transparent: true, opacity: ghost.opacity, depthWrite: false }));
        m.userData.own = true;
        m.matrixAutoUpdate = false;
        m.matrix.fromArray(ghost.matrix);
        m.raycast = () => {};
        pathGroup.add(m);
      }
    }
  };

  // ── Camera
  const viewDir = (v) => {
    const [yaw, pitch] = [v.yaw * DEG, v.pitch * DEG];
    return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch));
  };
  /** How the camera stands for a view: looking at the target, upright, then rolled. */
  const viewQuat = (v) => {
    const up = new THREE.Vector3(0, 0, Math.cos(v.pitch * DEG) >= 0 ? 1 : -1);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(viewDir(v), new THREE.Vector3(), up));
    return v.roll ? q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), v.roll * DEG)) : q;
  };
  // A jump to another view glides there. The state holds the view it is going to from the start, so nothing that reads it sees
  // a half-way view; only the drawing is behind.
  let anim = null;
  const endAnim = () => { anim = null; };
  const viewNow = () => ({ target: [...state.target], dist: state.dist, yaw: state.yaw, pitch: state.pitch, roll: state.roll ?? 0 });
  const shownView = () => {
    const k = anim ? Math.min(1, (performance.now() - anim.t0) / anim.ms) : 1;
    if (k >= 1) { anim = null; return viewNow(); }
    const s = k * k * (3 - 2 * k);
    const mix = (a, b) => a + (b - a) * s;
    const turn = (a, b) => a + (((((b - a) % 360) + 540) % 360) - 180) * s;
    const a = anim.from;
    return { target: a.target.map((c, i) => mix(c, state.target[i])), dist: mix(a.dist, state.dist), yaw: turn(a.yaw, state.yaw), pitch: mix(a.pitch, state.pitch), roll: turn(a.roll, state.roll ?? 0) };
  };
  const glide = (change) => {
    const from = shownView();
    const wasCamera = state.camView;
    change();
    const ms = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : option(app.settings, 'smoothView');
    anim = ms > 0 && !wasCamera && !state.camView ? { from, t0: performance.now(), ms } : null;
    redraw();
  };
  let posing = null; // { w, h } while the view is drawn as a picture of another size
  const size = () => posing ?? ({ w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) });
  let frameShare = null; // how much of the view the camera's picture takes: [across, down]
  const ROOM = 1.06;
  const updateCamera = () => {
    if (!posing) app.quads?.settle(area);
    const { w, h: H } = size();
    const doc = app.doc;
    const camObj = state.camView ? getObject(doc, doc.activeCamera) : null;
    const c = camObj ? cameraData(doc, camObj) : null;
    camera = (c ? c.kind !== 'ORTHO' : state.persp) ? persp : ortho;
    frameShare = null;
    if (camObj) {
      const m = worldMatrix(doc, camObj);
      const [at, turn, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
      m.decompose(at, turn, scale); // the camera's own scale is not part of where it looks
      camera.matrixAutoUpdate = false;
      camera.matrix.compose(at, turn, new THREE.Vector3(1, 1, 1));
      camera.matrixWorld.copy(camera.matrix);
      camera.matrixWorldInverse.copy(camera.matrix).invert();
      // The picture's frame fits inside the view, with a little room around it.
      frameShare = setLens(camera, c, doc.render.width, doc.render.height, w / H, posing ? 1 : ROOM / (state.camZoom ?? 1));
      if (state.camShift && !posing) {
        // The whole picture moved across the view.
        camera.projectionMatrix.premultiply(new THREE.Matrix4().makeTranslation(state.camShift[0], state.camShift[1], 0));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        frameShare.push(...state.camShift);
      }
    } else {
      const view = nav.follow(shownView());
      const pos = new THREE.Vector3(...view.target).add(viewDir(view).multiplyScalar(view.dist));
      persp.matrixAutoUpdate = true;
      if (camera === persp) {
        persp.position.copy(pos);
        persp.aspect = w / H;
        persp.near = Math.max(0.01, view.dist / 2000);
        persp.far = Math.max(1000, view.dist * 200);
        persp.updateProjectionMatrix();
      } else {
        const half = view.dist * Math.tan(22.5 * DEG);
        ortho.matrixAutoUpdate = true;
        Object.assign(ortho, { near: -5000, far: 5000, left: -half * (w / H), right: half * (w / H), top: half, bottom: -half });
        ortho.position.copy(pos);
        ortho.updateProjectionMatrix();
      }
      camera.up.set(0, 0, 1);
      camera.quaternion.copy(viewQuat(view));
      camera.updateMatrixWorld();
    }
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const forward = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    head.position.copy(eye).add(right.clone().multiplyScalar(state.dist * 0.5)).add(up.clone().multiplyScalar(state.dist * 0.7));
    head.target.position.set(...state.target);
    fill.position.copy(eye).add(right.clone().multiplyScalar(-state.dist)).sub(up.clone().multiplyScalar(state.dist * 0.3)).add(forward);
    fill.target.position.set(...state.target);
    head.target.updateMatrixWorld();
    fill.target.updateMatrixWorld();
  };

  const frameBox = (box) => {
    if (!box) return;
    state.target = v3.lerp(box.min, box.max, 0.5);
    const radius = Math.max(0.5, v3.dist(box.min, box.max) / 2);
    state.dist = Math.max(0.5, radius / Math.tan(22.5 * DEG)) * 1.15;
    state.camView = false;
  };
  const frameAll = () => { const list = app.doc.objects.filter((o) => nav.shows(o)); glide(() => frameBox(list.length ? worldBounds(app.doc, list) : null)); };
  const frameSelected = () => {
    const doc = app.doc;
    const obj = activeObject(doc);
    if (doc.mode === 'EDIT' && obj?.type === 'MESH' && obj.data.selV.length) {
      const m = worldMatrix(doc, obj);
      const q = new THREE.Vector3();
      const pts = obj.data.selV.map((i) => { q.set(...obj.data.verts[i]).applyMatrix4(m); return [q.x, q.y, q.z]; });
      const min = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])));
      const max = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
      glide(() => frameBox({ min, max }));
    } else if (bones.box() ?? points.box()) glide(() => frameBox(bones.box() ?? points.box())); else {
      const list = selectedObjects(doc);
      if (list.length) glide(() => frameBox(worldBounds(doc, list)));
    }
    redraw();
  };
  const jumpView = (yaw, pitch) => { state.yaw = yaw; state.pitch = pitch; state.roll = 0; state.camView = false; if (yaw % 90 === 0 && pitch % 90 === 0) state.persp = nav.onAxis(state.persp); };
  const setView = (yaw, pitch) => { endAnim(); jumpView(yaw, pitch); redraw(); };
  const glideView = (yaw, pitch) => glide(() => jumpView(yaw, pitch));

  // ── Draw
  let dirty = true;
  let realtime = null;
  let traced = null;
  let viewOnly = false;
  /** `why` = 'view': nothing but the view has changed. */
  const redraw = (why) => { viewOnly = why === 'view' && (viewOnly || !dirty); dirty = true; app.requestFrame(); };
  const camView = new CameraView(canvas, redraw);
  scene.add(camView.back);
  let lastW = 0;
  let lastH = 0;
  /** What lies over the scene to work with it, and is no part of its picture. */
  const marks = () => {
    const own = new Set([sync.root, sync.instanceRoot, sync.volumeRoot, sync.lightsGroup, studio]);
    const out = scene.children.filter((c) => !own.has(c) && !c.isLight);
    for (const item of sync.items.values()) for (const part of [item.hull, item.wire, item.points, item.mesh ? item.lines : null]) if (part) out.push(part);
    return out;
  };
  const keepMarks = () => { if (look.look) keepColours(...marks(), sync.lightsGroup); };

  const draw = () => {
    const { w, h: H } = size();
    if (w !== lastW || H !== lastH) { renderer.setSize(w, H, false); lastW = w; lastH = H; }
    const doc = app.doc;
    updateCamera();
    points.notes.sync();
    // Texture paint shows the picture being painted, whatever the viewport was set to.
    const shading = doc.mode === 'TEXTURE_PAINT' && (state.shading === 'SOLID' || state.shading === 'WIRE') ? 'MATERIAL' : state.shading;
    const rendered = shading === 'RENDERED';
    const lit = rendered ? underSky(doc) : doc;
    const full = rendered && realtimeWanted(lit);
    if (full && !realtime) { realtime = new RealtimeRenderer(renderer); realtime.onReady = redraw; }
    sync.realtime = full ? realtime : null;
    sync.hairWeights = doc.mode === 'PARTICLE_EDIT' && hairBrush.tool === 'WEIGHT';
    sync.only = nav.localIds();
    sync.apart = true;
    followVerts();
    sync.sync(doc, { shading, xray: state.xray, images: app.imageCache?.(), wires: state.wire, viewOnly });
    sync.syncLights(doc, rendered);
    updatePaths(doc);
    renderer.shadowMap.enabled = rendered;
    studio.visible = shading === 'SOLID' || shading === 'WIRE';
    for (const item of sync.items.values()) {
      if (item.wire && state.wire && item.group.visible && doc.mode !== 'EDIT') item.wire.visible = true;
    }
    const around = shading === 'MATERIAL' ? app.studioLights?.surroundings(state, pmrem) ?? null : null;
    scene.environment = shading === 'MATERIAL' ? around ?? envMap() : null;
    // A picture of surroundings has its top up, and so has this scene along Z.
    scene.environmentRotation.set(around ? Math.PI / 2 : 0, 0, 0);
    look.use(lookFor(shading, doc.render));
    if (rendered) {
      const c = lit.world.color;
      const k = lit.world.strength;
      scene.background = look.shown(c.map((x) => x * k));
      scene.environment = null;
    } else {
      const style = getComputedStyle(root);
      scene.background = new THREE.Color(style.getPropertyValue('--viewport-a').trim() || '#3b3b3b');
      gridStyle = { bg: style.getPropertyValue('--viewport-a').trim() || '#3b3b3b', text: style.getPropertyValue('--text').trim() || '#dcdcdc' };
    }
    updateGrid();
    grid.visible = state.grid && !rendered;
    if (frameShare) camView.update(doc, cameraData(doc, getObject(doc, doc.activeCamera)), frameShare, { w, H }, { images: app.imageCache?.(), rendered });
    else if (camView.shown !== false) camView.hide();
    cursor3d.visible = !rendered && !posing;
    cursor3d.position.set(...doc.cursor);
    const scale = camera === persp ? cursor3d.position.distanceTo(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)) * 0.07 : state.dist * 0.07;
    cursor3d.scale.setScalar(scale);
    cursor3d.quaternion.copy(new THREE.Quaternion().setFromRotationMatrix(camera.matrixWorld));
    const pts = [];
    for (const obj of selectedObjects(doc)) {
      const p = new THREE.Vector3().setFromMatrixPosition(worldMatrix(doc, obj));
      pts.push(p.x, p.y, p.z);
    }
    originsGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    origins.visible = pts.length > 0 && doc.mode === 'OBJECT' && !rendered;
    buildCage();
    transforms.updateGizmo();
    const undress = nav.beforeDraw(renderer, sync, { rendered, shading });
    keepMarks();
    if (full) realtime.render(lit, sync, camera, { width: renderer.domElement.width, height: renderer.domElement.height, images: app.imageCache?.(), fresh: !anim });
    else renderer.render(scene, camera);
    const over = drawTraced(lit, rendered);
    if (drawEffects(lit) || over) handlesOnTop();
    undress();
    nav.drawMarks();
    camView.drawFront(renderer);
    updateNavGizmo();
    meshes.tools.frame();
    paint.frame();
    updateTexts();
    treeGizmos.update();
    dirty = false;
    viewOnly = false;
    if (anim) redraw('view');
  };

  /** The view as it is drawn, as a picture of any size: its pixels, the top line first. `scene`: through the scene's camera, plain, instead of as the view is. */
  const shoot = async (width, height, { scene: plain = false } = {}) => {
    const kept = { camView: state.camView, shading: state.shading, grid: state.grid, gizmos: state.gizmos, pixels: renderer.getPixelRatio() };
    try {
      posing = { w: width, h: height };
      nav.shooting = true;
      state.gizmos = [];
      if (plain) Object.assign(state, { camView: Boolean(getObject(app.doc, app.doc.activeCamera)), shading: 'SOLID', grid: false });
      renderer.setPixelRatio(1);
      draw();
      // The path-traced view is asked for all of its samples.
      if (traced) for (const end = performance.now() + 600000; traced && traced.done < viewSettings(app.doc.render).samples && !traced.problem && performance.now() < end;) { await new Promise((r) => { setTimeout(r, 40); }); draw(); }
      const gl = renderer.getContext();
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const out = new Uint8ClampedArray(pixels.length);
      for (let y = 0; y < height; y++) out.set(pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
      for (let i = 3; i < out.length; i += 4) out[i] = 255;
      return out;
    } finally {
      posing = null;
      nav.shooting = false;
      const { pixels, ...looks } = kept;
      Object.assign(state, looks);
      renderer.setPixelRatio(pixels);
      lastW = 0;
      draw();
    }
  };

  /** What is seen, as a picture of any size without helpers or background: { width, height, rgba, clip }, `clip` taking places of the scene to it. */
  const grab = (width, height) => {
    draw();
    const { w, h: H } = size();
    const eye = camera.clone(false);
    // As high as the view shows, as wide as the picture's shape asks for.
    const k = (w / H) / (width / height);
    eye.matrixAutoUpdate = false;
    eye.matrixWorldAutoUpdate = false;
    eye.matrixWorld.copy(camera.matrixWorld);
    eye.matrixWorldInverse.copy(camera.matrixWorldInverse);
    eye.projectionMatrix.copy(camera.projectionMatrix);
    for (const i of [0, 4, 8, 12]) eye.projectionMatrix.elements[i] *= k;
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    const hidden = marks().filter((c) => c.visible);
    const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, samples: 4 });
    const [back, alpha] = [scene.background, renderer.getClearAlpha()];
    for (const c of hidden) c.visible = false;
    scene.background = null;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, eye);
    const light = new Float32Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, light);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(alpha);
    scene.background = back;
    for (const c of hidden) c.visible = true;
    target.dispose();
    const rgba = new Uint8ClampedArray(light.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const [i, o] = [((height - 1 - y) * width + x) * 4, (y * width + x) * 4];
      const a = Math.min(1, light[i + 3]);
      for (let c = 0; c < 3; c++) { const v = a > 0 ? light[i + c] / a : 0; rgba[o + c] = (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255; }
      rgba[o + 3] = a * 255;
    }
    redraw();
    return { width, height, rgba, clip: eye.projectionMatrix.clone().multiply(eye.matrixWorldInverse).toArray() };
  };

  /** The path tracer's picture over the quick one, with the transform gizmo back on top. */
  const drawTraced = (doc, rendered) => {
    if (!rendered || doc.render.viewEngine !== 'PATH') { if (traced) { traced.dispose(); traced = null; } return false; }
    traced ??= new ViewRender(renderer, redraw);
    const through = state.camView ? cameraData(doc, getObject(doc, doc.activeCamera)) : null;
    return traced.draw(withoutDrawings(doc, { render: false }), camera, { width: renderer.domElement.width, height: renderer.domElement.height, images: app.imageCache?.(), data: through, share: frameShare, moving: Boolean(anim), only: nav.localIds(), region: nav.regionShare() });
  };
  /** The handles stay in front of what is laid over the drawn view. */
  const handlesOnTop = () => {
    if (!transforms.helpers().some((c) => c.visible)) return;
    const others = scene.children.filter((c) => !transforms.helpers().includes(c) && c.visible);
    const [back, clear] = [scene.background, renderer.autoClear];
    for (const c of others) c.visible = false;
    scene.background = null;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = clear;
    scene.background = back;
    for (const c of others) c.visible = true;
  };
  let effects = null;
  /** Drawings with effects over what is drawn so far. */
  const drawEffects = (doc) => doc.objects.some((o) => o.effects?.length || hasBlends(o)) && (effects ??= new ViewEffects(renderer)).draw(doc, sync, camera);

  // ── Picking
  const ndc = (x, y) => { const { w, h: H } = size(); return new THREE.Vector2((x / w) * 2 - 1, -(y / H) * 2 + 1); };
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line = { threshold: 0.05 };
  const castAt = (x, y) => { raycaster.setFromCamera(ndc(x, y), camera); return raycaster; };
  const project = (p) => {
    const { w, h: H } = size();
    const v = new THREE.Vector3(...p).project(camera);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * H, z: v.z };
  };
  /** The nearest surface on the ray just cast, with its normal in the world. What is clipped away is not there. */
  const surfaceHit = () => {
    const hit = raycaster.intersectObjects(sync.pickables().filter((m) => m.isMesh), false).find((s) => nav.inClip([s.point.x, s.point.y, s.point.z]));
    return hit ? { point: hit.point, normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld) } : null;
  };
  const pickObject = (x, y) => pickObjects(x, y)[0] ?? null;
  /** Everything under the pointer, the nearest first. */
  const pickObjects = (x, y) => {
    castAt(x, y);
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const place = new THREE.Vector3();
    const { h: H } = size();
    const pixel = (2 * Math.tan(22.5 * DEG)) / H;
    const found = new Map();
    for (const target of sync.pickables()) {
      const obj = getObject(app.doc, target.userData.objId);
      if (!obj || !isSelectable(app.doc, obj)) continue;
      // A line can be picked within a few pixels, however far away it is: the threshold is in world units at its distance.
      if (target.isLineSegments) {
        const distance = camera === persp ? eye.distanceTo(place.setFromMatrixPosition(target.matrixWorld)) : state.dist;
        raycaster.params.Line.threshold = distance * pixel * option(app.settings, 'selectRadius') * 0.43;
      }
      const hit = raycaster.intersectObject(target, false).find((s) => nav.inClip([s.point.x, s.point.y, s.point.z]));
      if (hit && hit.distance < (found.get(obj) ?? Infinity)) found.set(obj, hit.distance);
    }
    return [...found].sort((a, b) => a[1] - b[1]).map(([obj]) => obj);
  };
  /** World positions of an edited mesh, and a test of whether a point is hidden behind the surface. */
  const worldVerts = (obj) => {
    const m = worldMatrix(app.doc, obj);
    const q = new THREE.Vector3();
    return obj.data.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
  };
  const seen = (obj) => {
    updateCamera();
    const { w, h: H } = size();
    const surface = state.xray || state.shading === 'WIRE' ? null : sync.items.get(obj.id)?.mesh ?? null;
    return meshSeen({ mesh: obj.data, world: worldMatrix(app.doc, obj), camera, w, h: H, surface, pictures: depths });
  };
  /** Everything whose place on screen is inside: a box, a lasso or a circle. */
  const regionSelect = (within, how) => {
    const doc = app.doc;
    const inside = (s) => s.z < 1 && within(s);
    const obj = activeObject(doc);
    if (strands.region(inside, how === 'xor' ? 'toggle' : how) || bones.region(inside, how) || points.region(inside, how) || meshes.region(inside, how)) return;
    if (doc.mode !== 'OBJECT') return;
    const ids = [];
    const m = new THREE.Vector3();
    // A region that lies within one wide face holds no corner and no edge of it.
    const spot = within.middle ?? mouse;
    const under = new Set(within(spot) ? pickObjects(spot.x, spot.y) : []);
    const can = new Set();
    for (const o of doc.objects) {
      if (!nav.shows(o) || !isSelectable(doc, o)) continue;
      can.add(o.id);
      if (under.has(o)) { ids.push(o.id); continue; }
      const item = sync.items.get(o.id);
      let hit = false;
      if (GEOMETRY_TYPES.has(o.type) && item?.evaluated?.verts?.length) {
        const mat = item.group.matrix;
        const list = item.evaluated.verts;
        const step = Math.max(1, Math.floor(list.length / 400));
        for (let i = 0; i < list.length && !hit; i += step) { m.set(list[i][0], list[i][1], list[i][2]).applyMatrix4(mat); hit = inside(project([m.x, m.y, m.z])); }
        hit ||= edgesTouch(item.evaluated, (i) => { m.set(...list[i]).applyMatrix4(mat); return project([m.x, m.y, m.z]); }, inside);
      } else {
        m.setFromMatrixPosition(worldMatrix(doc, o));
        hit = inside(project([m.x, m.y, m.z]));
      }
      if (hit) ids.push(o.id);
    }
    // A new region or "only these" leaves what cannot be seen or selected as it was.
    const kept = how === 'set' || how === 'and' ? doc.selected.filter((id) => !can.has(id)) : [];
    doc.selected = [...kept, ...combine(doc.selected.filter((id) => !kept.includes(id)), ids, how)];
    if (!doc.selected.includes(doc.activeId)) doc.activeId = doc.selected.at(-1) ?? doc.activeId;
    if (ids.length && how === 'set') doc.activeId = ids.at(-1);
  };

  // ── Transforms
  let mouse = { x: 0, y: 0 };
  /** G, R, S, or any mode by its name. `options.normalAxis`: along this world axis only (extrude). */
  const startModal = (type, options = {}) => { if (away) { mouse = local(away); away = null; } return transforms.start(type, options); };
  /** The last place of the pointer when it was not over the view: a transform chosen in a menu begins from there. */
  let away = null;
  const SNAP_PIXELS = 24;
  /** What the pointer is near, in world space: a vertex, the closest point of an edge, a face under it, or an object's centre. Things being moved do not count. */
  const snapPoint = (target, x) => {
    const doc = app.doc;
    const moving = x.kind === 'objects' ? new Set(x.list.map((e) => e.o.id)) : new Set();
    let best = null;
    let bestD = SNAP_PIXELS;
    let faceDist = Infinity;
    const consider = (p) => {
      const s = project(p);
      if (s.z > 1) return;
      const d = Math.hypot(s.x - mouse.x, s.y - mouse.y);
      if (d < bestD) { bestD = d; best = p; }
    };
    const q = new THREE.Vector3();
    const editing = doc.mode === 'EDIT' ? activeObject(doc) : null;
    for (const obj of doc.objects) {
      if (obj.hide || moving.has(obj.id)) continue;
      const m = worldMatrix(doc, obj);
      if (target === 'CENTER') { q.setFromMatrixPosition(m); consider(q.toArray()); continue; }
      if (!GEOMETRY_TYPES.has(obj.type)) continue;
      const mesh = obj === editing ? obj.data : evaluatedMesh(doc, obj);
      if (!mesh?.verts) continue;
      const selected = obj === editing ? selVSet(mesh) : null;
      const world = mesh.verts.map((v) => q.set(v[0], v[1], v[2]).applyMatrix4(m).toArray());
      if (target === 'FACE') {
        // The nearest surface under the pointer, wherever on it.
        const ray = castAt(mouse.x, mouse.y).ray;
        const [a, b, c, hit] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
        for (const [i, j, k] of triangulateIndices(mesh)) {
          if (selected?.has(i) || selected?.has(j) || selected?.has(k)) continue;
          if (!ray.intersectTriangle(a.fromArray(world[i]), b.fromArray(world[j]), c.fromArray(world[k]), false, hit)) continue;
          const d = hit.distanceTo(ray.origin);
          if (d < faceDist) { faceDist = d; best = hit.toArray(); }
        }
      } else if (target === 'VERTEX') {
        world.forEach((p, i) => { if (!selected?.has(i)) consider(p); });
      } else if (target === 'EDGE') {
        for (const e of edgeMap(mesh).values()) {
          if (selected?.has(e.a) || selected?.has(e.b)) continue;
          const [a, b] = [project(world[e.a]), project(world[e.b])];
          const [dx, dy] = [b.x - a.x, b.y - a.y];
          const k = Math.max(0, Math.min(1, ((mouse.x - a.x) * dx + (mouse.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          consider(world[e.a].map((c, i) => c + (world[e.b][i] - c) * k));
        }
      }
    }
    return best;
  };
  const { confirm: confirmModal, cancel: cancelModal } = transforms;

  // ── Strokes (sculpt, paint, grease pencil)
  const hitSurface = (x, y) => {
    const obj = activeObject(app.doc);
    const item = obj && sync.items.get(obj.id);
    if (!item?.mesh) return null;
    castAt(x, y);
    const hits = raycaster.intersectObject(item.mesh, false);
    if (!hits.length) return null;
    const inv = worldMatrix(app.doc, obj).clone().invert();
    const local = hits[0].point.clone().applyMatrix4(inv);
    const normal = hits[0].face.normal.clone();
    return { local: [local.x, local.y, local.z], normal: [normal.x, normal.y, normal.z], world: hits[0].point };
  };
  /** How long one pixel of the screen is at a point of the scene. */
  const pixelAt = (point) => {
    const { h: H } = size();
    if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / H;
    const depth = -point.clone().applyMatrix4(camera.matrixWorldInverse).z;
    return (2 * Math.max(depth, 1e-6) * Math.tan((camera.getEffectiveFOV() * DEG) / 2)) / H;
  };
  const strokeAt = (x, y, invert, last) => {
    const doc = app.doc;
    const stroke = last ?? {};
    if (doc.mode === 'PARTICLE_EDIT') hairStroke(app, hairView, stroke, x, y, invert);
    return stroke;
  };
  const planePoint = (x, y, through) => {
    castAt(x, y);
    const n = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, through);
    const out = new THREE.Vector3();
    return raycaster.ray.intersectPlane(plane, out) ?? through.clone();
  };

  // ── Pointer
  let drag = null;
  const local = (e) => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const boxEl = h('div', { className: 'box-select', style: { display: 'none' } });
  root.append(boxEl);
  const lassoEl = svg('<svg class="lasso-select" data-testid="lasso" style="display:none"><polygon/></svg>');
  const circleEl = h('div', { className: 'circle-select', dataset: { testid: 'circle-select' }, style: { display: 'none' } });
  root.append(lassoEl, circleEl);
  const brushEl = h('div', { className: 'brush-cursor', style: { display: 'none' } });
  root.append(brushEl);

  const inPaint = () => !strands.selecting() && ['SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'PARTICLE_EDIT', 'SCULPT_CURVES', 'PAINT_GPENCIL', 'SCULPT_GPENCIL', 'VERTEX_GPENCIL', 'WEIGHT_GPENCIL'].includes(app.doc.mode);
  /** What the hair brush asks of this view. */
  const hairView = {
    project: (p) => project(p),
    unproject: (x, y, through) => planePoint(x, y, new THREE.Vector3(...through)).toArray(),
    hit: (x, y) => { const s = hitSurface(x, y); return s && { point: s.world.toArray(), normal: new THREE.Vector3(...s.normal).transformDirection(worldMatrix(app.doc, activeObject(app.doc))).toArray() }; },
    eye: (p) => (camera === persp ? new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld).sub(new THREE.Vector3(...p)) : new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).multiplyScalar(state.dist * 4)).toArray(),
    get xray() { return state.xray; },
  };
  const scaleBrush = (k) => {
    if (points.hair.active()) points.hair.scale(k);
    else if (app.doc.mode === 'PARTICLE_EDIT') hairBrush.radius = Math.max(2, Math.min(500, Math.round(hairBrush.radius * k + Math.sign(k - 1))));
    app.invalidate();
  };

  // ── Drops from the Tools & Library panel: where it lands is the surface under the pointer, or the ground (Z = 0) seen
  // through it; a material lands on the object under the pointer.
  const LIBRARY_MIME = 'application/x-my3d-library';
  const dropTarget = (e) => {
    const p = local(e);
    castAt(p.x, p.y);
    const hit = raycaster.intersectObjects(sync.pickables().filter((m) => m.isMesh), false)[0];
    let point = hit?.point ?? null;
    if (!point) {
      const ground = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      point = raycaster.ray.intersectPlane(ground, new THREE.Vector3()) ?? planePoint(p.x, p.y, new THREE.Vector3(...app.doc.cursor));
    }
    const picked = pickObject(p.x, p.y);
    return { point: point.toArray(), objectId: picked?.id ?? hit?.object?.userData?.objId ?? null };
  };
  canvas.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes(LIBRARY_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  canvas.addEventListener('drop', (e) => {
    const text = e.dataTransfer?.getData(LIBRARY_MIME);
    if (!text) return;
    e.preventDefault();
    e.stopPropagation();
    app.setActiveArea(area);
    let item = null;
    try { item = JSON.parse(text); } catch { return; }
    app.libraryDrop?.(item, dropTarget(e));
  });

  const wheel = createWheel(canvas);
  const endless = createEndless({ size: () => size(), warp: (x, y) => { const r = root.getBoundingClientRect(); return (app.movePointer ?? movePointer)(r.left + x, r.top + y); } });
  const VIEW_DRAGS = new Set(['orbit', 'pan', 'zoom']);
  /** Where the pointer is, counted on over the edges of the view while something is moved or the view is turned. */
  const placed = (e) => endless.follow(local(e), option(app.settings, 'wrapPointer') && canvas.ownerDocument === document && (transforms.modal() ? !transforms.pointing() : VIEW_DRAGS.has(drag?.kind)));
  // A transform goes on while the pointer is over another part of the window, and a click there ends it as one in the view does.
  const outer = canvas.ownerDocument.defaultView;
  const beyond = {
    pointermove: (e) => {
      if (e.target === canvas) { away = null; return; }
      away = { clientX: e.clientX, clientY: e.clientY };
      if (!transforms.modal() || !e.isPrimary) return;
      mouse = placed(e);
      transforms.track(e);
      transforms.update();
      e.stopPropagation();
    },
    pointerdown: (e) => {
      if (e.target === canvas) { away = null; return; }
      away = { clientX: e.clientX, clientY: e.clientY };
      if (!transforms.modal()) return;
      transforms.pointerDown(e);
      e.preventDefault();
      e.stopPropagation();
      const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      const all = ['mousedown', 'mouseup', 'pointerup', 'click', 'contextmenu', 'dblclick'];
      for (const type of all) outer.addEventListener(type, eat, true);
      const stop = () => { for (const type of all) outer.removeEventListener(type, eat, true); outer.removeEventListener('pointerdown', stop, true); };
      outer.addEventListener('pointerup', () => outer.setTimeout(stop, 0), { capture: true, once: true });
      outer.addEventListener('pointerdown', stop, true);
    },
    keydown: (e) => { if (e.key === 'Control' || e.key === 'Shift') transforms.modifiers(e); },
    keyup: (e) => { if (e.key === 'Control' || e.key === 'Shift') transforms.modifiers(e); },
  };
  for (const [type, fn] of Object.entries(beyond)) outer.addEventListener(type, fn, true);
  /** A hand is less steady with a pen or a finger than with a mouse. */
  const slack = (e) => Math.max(option(app.settings, 'dragThreshold'), { pen: 6, touch: 10 }[e.pointerType] ?? 0);
  // How many clicks this is by the system's own measure of a double click.
  let clicks = 0;
  canvas.addEventListener('mousedown', (e) => { clicks = e.detail; });

  canvas.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    canvas.focus({ preventScroll: true });
    app.setActiveArea(area);
    const p = transforms.modal() ? mouse : local(e);
    mouse = p;
    if (transforms.pointerDown(e)) { e.preventDefault(); return; }
    rightRole = null;
    if (nav.pointerDown(e, p)) { e.preventDefault(); return; }
    if (paint.pointerDown(e, p)) { e.preventDefault(); return; }
    if (!circle && (meshes.tools.busy() || !transforms.overGizmo()) && meshes.tools.pointerDown(e, p)) { e.preventDefault(); return; }
    if (bones.pointerDown(e)) { e.preventDefault(); return; }
    if (!circle && !transforms.overGizmo() && ( (e.button === 2 && e.ctrlKey && bones.extrudeTo(p)) || points.pointerDown(e, p))) { e.preventDefault(); return; }
    if (circle) {
      if (e.button === 2) endCircle();
      else { drag = { kind: 'circle', how: e.button === 1 || e.shiftKey || e.ctrlKey ? 'sub' : 'add' }; canvas.setPointerCapture(e.pointerId); circleSelect(p, drag.how); }
      e.preventDefault();
      return;
    }
    const doc = app.doc;
    const action = dragAction(app.settings, e);
    const strokes = (inPaint() && !(boxOnce && strands.active()) && activeObject(doc)?.type === 'MESH') || (doc.mode === 'PAINT_GPENCIL' && activeObject(doc)?.type === 'GPENCIL');
    // The left button belongs to the brush, the cursor tool and the transform gizmo before it belongs to the table; with Alt it is the table's.
    if (e.button === 0 && !e.altKey) {
      if (transforms.overGizmo()) return;
      if (sessionTool.name === 'cursor' && !strokes && !strands.active()) { placeCursor(p); return; }
      if (strokes && doc.mode !== 'PAINT_GPENCIL') {
        const memo = strokeAt(p.x, p.y, e.ctrlKey, null);
        drag = { kind: 'stroke', invert: e.ctrlKey, memo };
        canvas.setPointerCapture(e.pointerId);
        app.touch();
        redraw();
        return;
      }
      if (strokes) {
        drag = { kind: 'gp', points: [gpPoint(p)] };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    // Whether this is a click or a drag shows once the pointer has moved; the middle button has no click, so it starts at once.
    const role = clickRole(app.settings, e);
    if (e.button === 2) rightRole = role;
    const boxed = boxOnce && e.button === 0;
    drag = { kind: 'press', action: boxed ? (e.shiftKey ? 'select-add' : e.ctrlKey ? 'select-sub' : 'select') : action, shape: boxed ? 'box' : null, role, button: e.button, x: p.x, y: p.y, how: e.ctrlKey || e.metaKey ? 'sub' : e.shiftKey ? 'toggle' : 'set', keys: { button: e.button, altKey: e.altKey, ctrlKey: e.ctrlKey || e.metaKey, shiftKey: e.shiftKey } };
    endBoxOnce();
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1) { e.preventDefault(); if (NAVIGATION.has(action)) startView(action, p, { held: e.shiftKey, alt: e.altKey }); }
  });
  /** Is there nothing to pick at this place: the floor or the background? */
  const onNothing = (x, y) => {
    if (app.doc.mode === 'OBJECT') return !pickObjects(x, y).length;
    if (meshes.active() && meshes.pick(activeObject(app.doc), x, y)) return false;
    return !castAt(x, y).intersectObjects(sync.pickables().filter((m) => m.isMesh), false).length;
  };
  /**
   * The view starts to turn, move or zoom. What it turns about is found once, as the drag begins. `free`: a left drag on
   * nothing, where Ctrl changes between turning and moving on the way. Shift pressed on the way keeps it level or upright;
   * `held`: Shift was down from the start, where it belongs to the table.
   */
  const startView = (kind, p, { free = false, held = false, alt = false } = {}) => {
    if (!nav.movesCamera() && (kind === 'orbit' || !nav.framed())) leaveCamera();
    drag = { kind, alt, x: p.x, y: p.y, about: kind === 'orbit' ? orbitPivot(p) : null, free, held, lock: createAxisLock() };
  };

  canvas.addEventListener('pointermove', (e) => {
    if (!e.isPrimary) return;
    const p = placed(e);
    const prev = mouse;
    mouse = p;
    if (inPaint() && !paint.active()) {
      const r = brushPixels();
      Object.assign(brushEl.style, { display: 'block', left: `${p.x}px`, top: `${p.y}px`, width: `${r * 2}px`, height: `${r * 2}px` });
    } else brushEl.style.display = 'none';
    if (circle) circleAt(p);
    if (nav.pointerMove(e, p) || paint.pointerMove(e, p)) return;
    if (!transforms.modal() && (bones.pointerMove() || points.pointerMove(e, p) || (!drag && meshes.tools.pointerMove(e, p)))) return;
    if (transforms.modal()) { transforms.track(e); transforms.update(); return; }
    if (!drag) return;
    const [dx, dy] = [p.x - prev.x, p.y - prev.y];
    if (drag.kind === 'press') {
      if (Math.hypot(p.x - drag.x, p.y - drag.y) < slack(e)) return;
      const d = drag;
      const free = d.shape || sessionTool.name === 'annotate' ? null : emptyDragAction(app.settings, d.keys, app.doc.mode);
      const holds = d.shape || sessionTool.name === 'annotate' ? null : objectDragAction(app.settings, d.keys, app.doc.mode);
      const tool = d.shape || !['OBJECT', 'EDIT', 'POSE'].includes(app.doc.mode) ? null : toolDragAction(app.settings, d.keys, sessionTool.name);
      if (tool) { drag = null; startFrom(d, tool, {}, e); return; }
      if (d.action === 'axis') { drag = null; lookAside(p.x - d.x, p.y - d.y); return; }
      const nothing = (free || holds) && onNothing(d.x, d.y);
      if (holds && !nothing) { drag = null; pressMove(d, holds === 'rotate' ? 'R' : 'G', { ctrlHeld: d.keys.ctrlKey, hand: { grab: castAt(d.x, d.y).intersectObjects(sync.pickables().filter((m) => m.isMesh), false)[0]?.point.toArray() ?? null } }, e); return; }
      const turns = nothing ? free : null;
      const does = turns ?? d.action;
      if (NAVIGATION.has(does)) {
        if (d.button === 2) rightRole = 'dragged';
        startView(does, { x: d.x, y: d.y }, { free: Boolean(turns), held: d.keys.shiftKey, alt: d.keys.altKey });
        if (turns) app.status(t('Turning the view. Ctrl: move it, Shift: only level or upright. Shift + drag from the start, or B: box select', '보기 회전 중. Ctrl: 이동, Shift: 수평·수직으로만. 처음부터 Shift + 끌기나 B: 상자 선택'));
        viewDrag(does, p.x - d.x, p.y - d.y, drag.about);
        return;
      }
      const picks = app.doc.mode === 'OBJECT' || app.doc.mode === 'EDIT' || strands.active() || bones.active();
      // A drag that does nothing is no click either; only the menu still opens for a hand that slips.
      if (!picks || sessionTool.name === 'annotate' || d.action === 'none') { if (d.role !== 'menu') d.role = 'none'; return; }
      if (d.button === 2) rightRole = 'dragged';
      if (d.action === 'move') { drag = null; pressMove(d); return; }
      const both = d.keys.ctrlKey && d.keys.shiftKey;
      // Shift and Ctrl together keep only what was selected before too; a button set to the lasso takes away with both.
      const how = d.action === 'lasso' ? (both || (d.keys.shiftKey && !d.keys.ctrlKey) ? 'sub' : 'set') : both && d.action.startsWith('select') ? 'and' : { 'select-add': 'add', 'select-sub': 'sub' }[d.action] ?? 'set';
      drag = { kind: 'region', x: d.x, y: d.y, how, shape: d.shape ?? (d.action === 'lasso' ? 'lasso' : option(app.settings, 'selectShape')), points: [[d.x, d.y]] };
      if (drag.shape === 'circle') { if (drag.how === 'and') drag.how = 'sub'; circleSelect({ x: d.x, y: d.y }, drag.how); if (drag.how === 'set') drag.how = 'add'; }
    }
    if (drag.kind === 'orbit' || drag.kind === 'pan' || drag.kind === 'zoom') {
      if (!e.shiftKey) drag.held = false;
      if (drag.free) {
        const kind = e.ctrlKey || e.metaKey ? 'pan' : 'orbit';
        if (kind !== drag.kind) startView(kind, p, { free: true });
      }
      const [mx, my] = drag.kind === 'zoom' ? [dx, dy] : drag.lock(dx, dy, e.shiftKey && !drag.held);
      if (mx || my) { if (drag.kind === 'orbit') turnHeld(drag, mx, my, e.altKey && !drag.alt); else viewDrag(drag.kind, mx, my, drag.about); }
    } else if (drag.kind === 'circle') {
      circleSelect(p, drag.how);
    } else if (drag.kind === 'region') {
      if (drag.shape === 'circle') circleSelect(p, drag.how);
      else if (drag.shape === 'lasso') {
        drag.points.push([p.x, p.y]);
        lassoEl.style.display = 'block';
        lassoEl.querySelector('polygon').setAttribute('points', drag.points.map((q) => q.join(',')).join(' '));
      } else Object.assign(boxEl.style, { display: 'block', left: `${Math.min(p.x, drag.x)}px`, top: `${Math.min(p.y, drag.y)}px`, width: `${Math.abs(p.x - drag.x)}px`, height: `${Math.abs(p.y - drag.y)}px` });
    } else if (drag.kind === 'stroke') {
      drag.memo = strokeAt(p.x, p.y, drag.invert, drag.memo);
      app.touch();
      redraw();
    } else if (drag.kind === 'gp') {
      drag.points.push(gpPoint(p));
      gpPreview(drag.points);
    }
  });

  const finishDrag = (e) => {
    if (!e.isPrimary) return;
    if (transforms.pointerUp(e) || nav.pointerUp(e, local(e)) || paint.pointerUp(e, local(e))) return;
    if (points.pointerUp(e) || meshes.tools.pointerUp(e, local(e))) return;
    if (!drag) return;
    const d = drag;
    drag = null;
    const p = local(e);
    const doc = app.doc;
    if (d.free) app.status('');
    if (d.kind === 'press') {
      if (d.button === 1 && d.action === 'axis') app.op('view3d.view_center_pick', { location: [d.x, size().h - d.y] });
      else if (d.button !== 1 && meshes.click(p, d.keys)) { if (d.button === 2) rightRole = 'dragged'; } else if (d.role === 'cursor') placeCursor(p);
      else if (d.role === 'menu') { if (d.menuAt) openMenu(contextItems(), d.menuAt[0], d.menuAt[1]); } else if (d.role === 'select' && sessionTool.name !== 'annotate' && !(d.keys.altKey && nav.choose(d.how))) clickSelect({ x: d.x, y: d.y }, d.how, e.timeStamp);
    } else if (d.kind === 'circle') {
      app.selectionDone();
    } else if (d.kind === 'region') {
      for (const el of [boxEl, lassoEl, circleEl]) el.style.display = 'none';
      if (d.shape === 'lasso') regionSelect((s) => insideLasso(d.points, s.x, s.y), d.how);
      else if (d.shape !== 'circle') {
        const r = { x0: Math.min(p.x, d.x), x1: Math.max(p.x, d.x), y0: Math.min(p.y, d.y), y1: Math.max(p.y, d.y) };
        regionSelect((s) => s.x >= r.x0 && s.x <= r.x1 && s.y >= r.y0 && s.y <= r.y1, d.how);
      }
      app.selectionDone();
    } else if (d.kind === 'stroke') {
      app.commit(nameOf(HAIR_BRUSHES[hairBrush.tool] ?? { en: 'Brush Stroke', ko: '브러시 스트로크' }));
    } else if (d.kind === 'gp') {
      gpPreview(null);
      const gp = activeObject(doc)?.data;
      if (gp?.tool === 'SCULPT') {
        // Twist turns about the line of sight, in the object's own space.
        const toward = camera.getWorldDirection(new THREE.Vector3()).negate().transformDirection(worldMatrix(doc, activeObject(doc)).clone().invert());
        app.op('gpencil.sculpt', { tool: gp.sculptTool ?? 'SMOOTH', points: d.points, radius: gp.sculptRadius ?? 0.3, strength: gp.sculptStrength ?? 0.5, invert: Boolean(gp.sculptInvert), normal: [toward.x, toward.y, toward.z] });
      } else if (gp?.tool === 'ERASE') app.op('gpencil.erase', { points: d.points });
      else if (gp?.tool === 'FILL') {
        const look = camera.getWorldDirection(new THREE.Vector3()).transformDirection(worldMatrix(doc, activeObject(doc)).clone().invert());
        if (!app.op('gpencil.fill', { point: d.points[0], normal: [look.x, look.y, look.z], color: gp.brushColor ?? [0.8, 0.2, 0.1], gap: gp.fillGap ?? 0.05 })) app.status(t('No closed outline here: raise Close Gaps, or draw the missing line', '여기에는 닫힌 윤곽선이 없습니다. 틈 메우기를 키우거나 빠진 선을 그리세요'), true);
      } else if (gp?.tool === 'VERTEX_PAINT') app.op('gpencil.vertex_paint', { points: d.points, color: gp.brushColor ?? [0.8, 0.2, 0.1], radius: gp.sculptRadius ?? 0.3, strength: gp.sculptStrength ?? 0.5, mode: gp.paintMode ?? 'DRAW' });
      else if (gp?.tool === 'WEIGHT_PAINT') app.op('gpencil.weight_paint', { points: d.points, group: gp.paintGroup || 'Group', weight: gp.paintWeight ?? 1, radius: gp.sculptRadius ?? 0.3, strength: gp.sculptStrength ?? 0.5 });
      else if (d.points.length > 1) app.op('gpencil.stroke_add', { points: d.points });
    }
    redraw();
  };
  /** A click of the select button: one thing under the pointer. Clicking the same spot again goes on to what lies behind it. */
  let lastClick = null;
  const clickSelect = (p, how, time) => {
    const doc = app.doc;
    const obj = activeObject(doc);
    const same = Boolean(lastClick) && lastClick.mode === doc.mode && Math.hypot(p.x - lastClick.x, p.y - lastClick.y) <= Math.max(5, option(app.settings, 'dragThreshold'));
    const double = same && how === 'set' && !lastClick.double && (time - lastClick.time < 350 || (clicks === 2 && time - lastClick.time < 2000));
    const before = lastClick;
    lastClick = { x: p.x, y: p.y, time, mode: doc.mode, double, hit: null };
    const keeps = !option(app.settings, 'clickEmptyDeselects');
    if (strands.click(p, how) || bones.click(p, how) || points.click(p, how, double)) return;
    if (meshes.active()) {
      const pick = meshes.pick(obj, p.x, p.y);
      if (double && pick && option(app.settings, 'doubleClickEdit')) { app.op('mesh.select_linked'); return; }
      meshes.applyPick(obj, pick, how);
      app.commitSelection();
      return;
    }
    if (doc.mode !== 'OBJECT') return;
    const hits = pickObjects(p.x, p.y);
    if (double && before.hit && before.hit === doc.activeId && option(app.settings, 'doubleClickEdit') && app.canRun('object.editmode_toggle')) { app.op('object.editmode_toggle'); return; }
    let hit = hits[0] ?? null;
    if (same && how === 'set' && hits.length > 1 && option(app.settings, 'cycleOverlaps')) {
      const at = hits.findIndex((o) => o.id === doc.activeId && doc.selected.includes(o.id));
      if (at >= 0) hit = hits[(at + 1) % hits.length];
    }
    lastClick.hit = hit?.id ?? null;
    if (!hit && (how !== 'set' || keeps)) return;
    if (how === 'sub') {
      if (!doc.selected.includes(hit.id)) return;
      doc.selected = doc.selected.filter((id) => id !== hit.id);
      app.selectionDone();
      return;
    }
    app.op('object.select_set', { id: hit?.id ?? '', extend: how === 'toggle' });
  };
  /** A drag that moves what it began on: picks it first when it was not selected, and lets go where the button does. */
  const pressMove = (d, how = 'G', options = {}, keys = {}) => {
    const doc = app.doc;
    const obj = activeObject(doc);
    if (doc.mode === 'OBJECT') {
      const hit = pickObject(d.x, d.y);
      if (hit && !doc.selected.includes(hit.id)) app.op('object.select_set', { id: hit.id, extend: false });
    } else if (strands.active()) strands.pressPick({ x: d.x, y: d.y });
    else if (bones.active()) bones.pressPick({ x: d.x, y: d.y });
    else if (obj?.type === 'MESH') {
      const pick = meshes.pick(obj, d.x, d.y);
      if (pick && !meshes.isOn(obj.data, pick)) { meshes.applyPick(obj, pick, 'set'); app.commitSelection(); }
    } else points.pressPick({ x: d.x, y: d.y });
    startFrom(d, how, options, keys);
  };
  /** The transform a drag starts: it counts from where the button went down, and lets go where the button does. */
  const startFrom = (d, how, options, keys) => {
    const now = mouse;
    mouse = { x: d.x, y: d.y };
    startModal(how, { release: true, ...options });
    mouse = now;
    if (transforms.modal()) { transforms.track({ shiftKey: options.hand ? keys.shiftKey : false }); transforms.update(); }
  };

  // Circle select (C): a round brush that selects; with Shift, Ctrl or the middle button it takes away. The wheel sizes it.
  let circle = false;
  const circleAt = (p) => {
    const r = option(app.settings, 'circleRadius');
    Object.assign(circleEl.style, { display: 'block', left: `${p.x}px`, top: `${p.y}px`, width: `${r * 2}px`, height: `${r * 2}px` });
  };
  const resizeCircle = (k) => {
    app.settings.circleRadius = Math.max(4, Math.min(300, Math.round(option(app.settings, 'circleRadius') * k)));
    app.saveSettings();
    circleAt(mouse);
  };
  const circleSelect = (p, how) => {
    circleAt(p);
    const r = option(app.settings, 'circleRadius');
    regionSelect((s) => Math.hypot(s.x - p.x, s.y - p.y) <= r, how);
    app.selecting();
    redraw();
  };
  const startCircle = () => {
    circle = true;
    circleAt(mouse);
    app.status(t('Circle select: drag selects, Shift or middle drag removes, the wheel sizes it. Right click, Enter or Esc ends', '원 선택: 끌면 선택, Shift 또는 가운데 끌기는 제거, 휠로 크기 조절. 오른쪽 클릭, Enter, Esc로 끝냅니다'));
  };
  const endCircle = () => { circle = false; circleEl.style.display = 'none'; rightRole = 'dragged'; app.status(''); };
  // Box select (B): the next left drag draws a box, whatever the table says of it.
  let boxOnce = false;
  const endBoxOnce = () => { if (boxOnce) { boxOnce = false; canvas.style.cursor = ''; app.status(''); } };
  const startBoxOnce = () => { boxOnce = true; canvas.style.cursor = 'crosshair'; app.status(t('Box select: drag over what to select, with Shift to add and Ctrl to remove. Esc cancels', '상자 선택: 선택할 것 위로 끌어 주세요. Shift는 추가, Ctrl은 제거, Esc는 취소')); };

  /** Did the turn begin upside down? Then left and right are the other way round on the screen. */
  let headlong = false;
  /** What turning goes round: the selection, the surface under the pointer, or null for the middle of the view. */
  const orbitPivot = (p) => {
    headlong = Math.cos(state.pitch * DEG) < 0 && !state.camView;
    const about = option(app.settings, 'orbitAround');
    if (about === 'selection') { const c = orbitCenter(app.doc); return c && new THREE.Vector3(...c); }
    if (about === 'pointer' && p) {
      castAt(p.x, p.y);
      return raycaster.intersectObjects(sync.pickables().filter((m) => m.isMesh), false)[0]?.point.clone() ?? null;
    }
    return null;
  };
  /** Leaving the camera's view goes on from what it showed, not from wherever the view was before. */
  const leaveCamera = () => {
    endAnim();
    if (!state.camView) return;
    updateCamera();
    const m = camera.matrixWorld.clone();
    const z = new THREE.Vector3().setFromMatrixColumn(m, 2).normalize();
    fromBasis(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m)));
    if (option(app.settings, 'orbitStyle') !== 'trackball') state.roll = 0;
    state.target = new THREE.Vector3().setFromMatrixPosition(m).sub(z.multiplyScalar(state.dist)).toArray();
    state.camView = false;
    updateCamera();
  };
  /** Yaw, pitch and roll of a view that is turned any way at all. */
  const fromBasis = (q) => {
    const z = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    state.pitch = Math.max(-89.99, Math.min(89.99, Math.asin(Math.max(-1, Math.min(1, z.z))) / DEG));
    if (Math.hypot(z.x, z.y) > 1e-5) state.yaw = Math.atan2(z.x, -z.y) / DEG;
    state.roll = 0;
    const flat = viewQuat(state);
    const [ux, uy] = [new THREE.Vector3(1, 0, 0).applyQuaternion(flat), new THREE.Vector3(0, 1, 0).applyQuaternion(flat)];
    state.roll = Math.atan2(-up.dot(ux), up.dot(uy)) / DEG;
  };
  /** One step of a turn by hand. While Alt is held (`snaps`) the view stays on the nearest straight or diagonal way to look, and goes on freely without it. */
  const turnHeld = (d, dx, dy, snaps) => {
    if (d.loose) Object.assign(state, d.loose, { target: [...d.loose.target] });
    d.loose = null;
    viewDrag('orbit', dx, dy, d.about);
    const to = snaps && !state.camView && !app.quads?.locked(area) ? nearAxisView(state.yaw, state.pitch) : null;
    if (!to) return;
    d.loose = { yaw: state.yaw, pitch: state.pitch, roll: state.roll ?? 0, persp: state.persp, target: [...state.target] };
    const before = viewQuat(state);
    nav.moving(() => {
      Object.assign(state, to, { roll: 0 });
      if (d.about) state.target = new THREE.Vector3(...state.target).sub(d.about).applyQuaternion(viewQuat(state).multiply(before.invert())).add(d.about).toArray();
      if (option(app.settings, 'autoPersp') && to.yaw % 90 === 0 && to.pitch % 90 === 0) state.persp = false;
    });
    redraw('view');
  };
  /** Alt + a middle drag: the view along the axis on that side of the present one. */
  const lookAside = (dx, dy) => app.op('view3d.view_axis', { type: Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'RIGHT' : 'LEFT') : dy < 0 ? 'TOP' : 'BOTTOM', relative: true });
  /** One step of turning, moving or zooming the view, however the drag began. `about`: the point it turns round. */
  const viewDrag = (kind, dx, dy, about = null) => nav.moving(() => turnView(kind, dx, dy, about));
  const turnView = (kind, dx, dy, about) => {
    const o = (key) => option(app.settings, key);
    // One of four straight views is moved instead.
    if (kind === 'orbit' && app.quads?.locked(area)) kind = 'pan';
    if (kind !== 'orbit' && nav.framed()) {
      // Looking through the camera, its picture is moved and enlarged; the camera stays where it is.
      const along = (o('zoomAxis') === 'horizontal' ? -dx : dy) * (o('invertZoom') ? -1 : 1);
      if (kind === 'pan') nav.moveFrame((dx * o('panSpeed')) / 100, (dy * o('panSpeed')) / 100); else nav.zoomFrame(Math.exp(along * 0.01 * (o('zoomSpeed') / 100)));
      return;
    }
    leaveCamera();
    if (kind === 'orbit') {
      state.persp = nav.offAxis(state.persp);
      const speed = 0.4 * (o('orbitSpeed') / 100);
      const [tx, ty] = [dx * speed * (o('invertOrbitX') ? -1 : 1), dy * speed * (o('invertOrbitY') ? -1 : 1)];
      const before = viewQuat(state);
      if (o('orbitStyle') === 'trackball') {
        const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -tx * DEG).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -ty * DEG));
        fromBasis(before.clone().multiply(turn));
      } else {
        state.roll = 0;
        state.yaw -= headlong ? -tx : tx;
        state.pitch = Math.max(-179, Math.min(179, state.pitch + ty));
      }
      if (about) {
        const turned = viewQuat(state).multiply(before.invert());
        state.target = new THREE.Vector3(...state.target).sub(about).applyQuaternion(turned).add(about).toArray();
      }
    } else if (kind === 'pan') {
      const { h: H } = size();
      const unit = ((2 * state.dist * Math.tan(22.5 * DEG)) / H) * (o('panSpeed') / 100);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      state.target = new THREE.Vector3(...state.target).add(right.multiplyScalar(-dx * unit)).add(up.multiplyScalar(dy * unit)).toArray();
    } else if (kind === 'zoom') {
      const along = (o('zoomAxis') === 'horizontal' ? -dx : dy) * (o('invertZoom') ? -1 : 1);
      zoomBy(Math.exp(along * 0.01 * (o('zoomSpeed') / 100)));
    }
    redraw('view');
  };
  /** Distance × k. With a pointer, what is under it stays under it. */
  const zoomBy = (k, p = null) => {
    const dist = Math.max(0.05, Math.min(1e5, state.dist * k));
    const real = dist / state.dist;
    if (p) {
      updateCamera();
      const centre = new THREE.Vector3(...state.target);
      state.target = centre.clone().add(planePoint(p.x, p.y, centre).sub(centre).multiplyScalar(1 - real)).toArray();
    }
    state.dist = dist;
  };
  canvas.addEventListener('pointerup', finishDrag);
  canvas.addEventListener('pointercancel', (e) => { if (!e.isPrimary) return; if (transforms.modal()?.release) transforms.cancel(); points.cancel(); bones.cancel(); paint.cancel(); drag = null; for (const el of [boxEl, lassoEl, circleEl]) el.style.display = 'none'; });
  canvas.addEventListener('pointerleave', () => { brushEl.style.display = 'none'; if (circle && !drag) circleEl.style.display = 'none'; });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (transforms.modal() || circle || nav.menu() || paint.busy()) return;
    // macOS and Linux ask for the menu when the button goes down, Windows when it comes up: only a button that did not drag gets it.
    if (drag?.kind === 'press' && drag.button === 2) { if (rightRole === 'menu') drag.menuAt = [e.clientX, e.clientY]; return; }
    const role = rightRole;
    rightRole = null;
    // Without a role it is the keyboard's menu key.
    if (role && role !== 'menu') return;
    openMenu(contextItems(), e.clientX, e.clientY);
  });
  /** Two fingers turn round one point until they rest: what they started on. */
  let turning = { time: -Infinity, about: null };
  const wheelPivot = (e) => { turning = { time: e.timeStamp, about: e.timeStamp - turning.time < 250 ? turning.about : orbitPivot(local(e)) }; return turning.about; };
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = wheel.read(e);
    const delta = w.along;
    const turns = () => wheel.steps(w.notches, e.timeStamp);
    if (nav.wheel(e, { ...w, turns }) || (!w.pinch && paint.wheel(e))) return;
    if (circle) { resizeCircle(0.88 ** turns()); return; }
    if (meshes.tools.wheel(e, turns)) return;
    if (inPaint() && e.ctrlKey && !w.pinch) { scaleBrush(0.9 ** w.notches); return; }
    const action = wheelAction(app.settings, e, w.pinch);
    if (action === 'none' || !delta) return;
    if (action === 'frame') { const by = turns(); if (by) app.setFrame(app.doc.frame + by); return; }
    if (action === 'zoom') {
      // A pinch goes with the fingers; a wheel by its notches, or the part of one that a fine wheel or two fingers send.
      const by = w.pinch ? w.dy / 100 : Math.log(1.12) * (option(app.settings, 'zoomSpeed') / 100) * w.notches * (option(app.settings, 'invertZoom') ? -1 : 1);
      nav.zoomBy(Math.exp(by), option(app.settings, 'zoomToPointer') ? local(e) : null);
    } else if (action === 'orbit') viewDrag('orbit', -w.dx * 0.5, -w.dy * 0.5, wheelPivot(e));
    else if (action === 'pan') viewDrag('pan', -w.dx, -w.dy);
    else if (action === 'pan-x') viewDrag('pan', -delta * 0.5, 0);
    else if (action === 'pan-y') viewDrag('pan', 0, -delta * 0.5);
  }, { passive: false });

  const brushPixels = () => {
    if (points.hair.active()) return points.hair.radius();
    if (app.doc.mode === 'PARTICLE_EDIT') return hairBrush.radius;
    return 20;
  };
  const placeCursor = (p) => {
    const obj = activeObject(app.doc);
    castAt(p.x, p.y);
    const out = surfaceHit()?.point ?? planePoint(p.x, p.y, new THREE.Vector3(...app.doc.cursor));
    app.doc.cursor = out.toArray();
    void obj;
    app.commit(t('Set 3D Cursor', '3D 커서 설정'));
    redraw();
  };
  const gpPoint = (p) => {
    const obj = activeObject(app.doc);
    const w = planePoint(p.x, p.y, new THREE.Vector3(...app.doc.cursor));
    const q = w.applyMatrix4(worldMatrix(app.doc, obj).clone().invert());
    return [q.x, q.y, q.z];
  };
  let gpLine = null;
  const gpPreview = (points) => {
    if (gpLine) { scene.remove(gpLine); gpLine.geometry.dispose(); gpLine = null; }
    if (points?.length > 1) {
      gpLine = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3)), new THREE.LineBasicMaterial({ color: 0x000000 }));
      gpLine.matrixAutoUpdate = false;
      gpLine.matrix.copy(worldMatrix(app.doc, activeObject(app.doc)));
      scene.add(gpLine);
    }
    redraw();
  };

  // ── Nav gizmo
  const NS = 'http://www.w3.org/2000/svg';
  const navSvg = document.createElementNS(NS, 'svg');
  navSvg.setAttribute('class', 'nav-gizmo');
  navSvg.setAttribute('viewBox', '-42 -42 84 84');
  navSvg.dataset.testid = 'nav-gizmo';
  root.append(navSvg);
  // Dragging the gizmo turns the view, so that a mouse without a middle button (or a touchpad) can do it too.
  navSvg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    app.setActiveArea(area);
    const win = navSvg.ownerDocument.defaultView;
    let [lastX, lastY] = [e.clientX, e.clientY];
    let moved = false;
    let about = null;
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      if (!moved) about = orbitPivot(null);
      moved = true;
      viewDrag('orbit', (ev.clientX - lastX) * 1.25, (ev.clientY - lastY) * 1.25, about);
      [lastX, lastY] = [ev.clientX, ev.clientY];
    };
    const onUp = () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      if (!moved) return;
      // The click that follows a drag must not snap the view to an axis.
      win.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true });
      win.setTimeout(() => win.dispatchEvent(new win.Event('click')), 0);
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
  });
  const NAV =[['X', [1, 0, 0], '#e8596a', 90, 0], ['Y', [0, 1, 0], '#8cc63f', 180, 0], ['Z', [0, 0, 1], '#4f9cf0', state.yaw, 89.99], ['-X', [-1, 0, 0], '#8e3b45', -90, 0], ['-Y', [0, -1, 0], '#5a7d2a', 0, 0], ['-Z', [0, 0, -1], '#335f95', state.yaw, -89.99]];
  const updateNavGizmo = () => {
    navSvg.style.display = app.settings.showNavGizmo === false ? 'none' : '';
    while (navSvg.firstChild) navSvg.firstChild.remove();
    const hint = document.createElementNS(NS, 'title');
    hint.textContent = t('Drag to rotate the view, click an axis to look along it', '끌면 보는 방향이 회전하고, 축을 클릭하면 그 방향에서 봅니다');
    navSvg.append(hint);
    const inverse = camera.matrixWorld.clone().invert();
    const items = NAV.map(([name, axis, color, yaw, pitch]) => {
      const v = new THREE.Vector3(...axis).transformDirection(inverse);
      return { name, x: v.x * 30, y: -v.y * 30, z: v.z, color, yaw, pitch };
    }).sort((a, b) => a.z - b.z);
    for (const it of items) {
      if (!it.name.startsWith('-')) {
        const line = document.createElementNS(NS, 'line');
        for (const [k, v] of [['x1', 0], ['y1', 0], ['x2', it.x], ['y2', it.y], ['stroke', it.color], ['stroke-width', 2]]) line.setAttribute(k, v);
        navSvg.append(line);
      }
      const c = document.createElementNS(NS, 'circle');
      for (const [k, v] of [['cx', it.x], ['cy', it.y], ['r', it.name.startsWith('-') ? 6 : 8], ['fill', it.color]]) c.setAttribute(k, v);
      c.dataset.axis = it.name;
      c.addEventListener('click', () => glideView(it.name.endsWith('Z') ? state.yaw : it.yaw, it.pitch));
      navSvg.append(c);
      if (!it.name.startsWith('-')) {
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', it.x);
        label.setAttribute('y', it.y);
        label.textContent = it.name;
        navSvg.append(label);
      }
    }
    const right = state.sidebar ? 226 : 8;
    navSvg.style.right = `${right}px`;
    navButtons.style.right = `${right + 28}px`;
  };
  /** Buttons to drag on, for a mouse or touchpad with nothing else free. */
  const navDrag = (kind) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    app.setActiveArea(area);
    let [x, y] = [e.clientX, e.clientY];
    const move = (m) => { viewDrag(kind, m.clientX - x, m.clientY - y); x = m.clientX; y = m.clientY; };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const navButtons = h('div', { className: 'nav-buttons' },
    h('button', { type: 'button', className: 'tool-btn', title: t('Show or hide the sidebar (N)', '사이드바 표시·숨김 (N)'), dataset: { testid: 'nav-sidebar' }, onClick: () => { state.sidebar = !state.sidebar; update(); redraw(); } }, icon('ed-properties', 15)),
    h('button', { type: 'button', className: 'tool-btn', title: t('Drag to move the view', '끌어서 보기 이동'), dataset: { testid: 'nav-pan' }, onPointerdown: navDrag('pan') }, icon('hand', 15)),
    h('button', { type: 'button', className: 'tool-btn', title: t('Drag to zoom the view', '끌어서 확대·축소'), dataset: { testid: 'nav-zoom' }, onPointerdown: navDrag('zoom') }, icon('search', 15)),
    h('button', { type: 'button', className: 'tool-btn', title: t('Toggle camera view (Numpad 0)', '카메라 시점 전환 (숫자패드 0)'), dataset: { testid: 'nav-camera' }, onClick: () => { state.camView = !state.camView; redraw(); } }, icon('camera', 15)),
    h('button', { type: 'button', className: 'tool-btn', title: t('Perspective / orthographic (Numpad 5)', '원근/직교 전환 (숫자패드 5)'), onClick: () => { nav.onAxis(null); state.persp = !state.persp; redraw(); } }, icon('grid', 15)));
  root.append(navButtons);

  const emptyHint = h('div', { className: 'view-empty', dataset: { testid: 'view-empty' } }, h('strong', null, t('An empty scene', '빈 장면')), h('span', null, t('Use Add in the header, or Shift+A, to put something here.', '머리글의 추가 메뉴나 Shift+A로 무언가를 넣어 보세요.')));
  root.append(emptyHint);
  const viewText = h('div', { className: 'view-text' });
  root.append(viewText);
  const statsText = h('div', { className: 'stats-text' });
  root.append(statsText);
  const updateTexts = () => {
    const doc = app.doc;
    const obj = activeObject(doc);
    const kind = state.camView ? t('Camera', '카메라') : state.persp ? t('User Perspective', '사용자 원근') : t('User Orthographic', '사용자 직교');
    viewText.textContent = `${kind}\n(${doc.frame}) ${obj?.name ?? ''}`;
    viewText.style.left = state.toolbar ? `${(toolbar.offsetWidth || 34) + 8}px` : '8px';
    emptyHint.style.display = app.doc.objects.length ? 'none' : '';
    if (state.stats) {
      let tris = 0;
      let verts = 0;
      for (const item of sync.items.values()) { if (item.group.visible && item.evaluated) { verts += item.evaluated.verts.length; tris += item.mesh ? item.mesh.geometry.getAttribute('position').count / 3 : 0; } }
      statsText.textContent = `${t('Objects', '오브젝트')} ${doc.selected.length}/${doc.objects.length}\n${t('Vertices', '꼭짓점')} ${verts}\n${t('Triangles', '삼각형')} ${tris}`;
    } else statsText.textContent = '';
  };

  // ── Toolbar, sidebar, Adjust Last Operation
  const toolbar = h('div', { className: 'toolbar-t', dataset: { testid: 'tool-shelf' } });
  root.append(toolbar);
  const sidebar = h('div', { className: 'sidebar-n', dataset: { testid: 'sidebar' } });
  root.append(sidebar);
  const adjust = h('div', { className: 'adjust-panel', dataset: { testid: 'adjust-panel' } });
  root.append(adjust);
  const shelf = createAssetShelf(app, root);

  const toolButton = (name, iconName, title, onClick, on) => h('button', { type: 'button', className: `tool-btn${on ? ' on' : ''}`, title, dataset: { testid: `tool-${name}` }, onClick }, icon(iconName, 16), h('span', { className: 'tool-name' }, title));
  const shapeItems = () => [
    ...selectShapes().map(([id, label]) => ({ label, icon: { box: 'tool-box', lasso: 'tool-lasso', circle: 'tool-circle' }[id], checked: option(app.settings, 'selectShape') === id, testid: `select-shape-${id}`, onClick: () => { app.settings.selectShape = id; app.saveSettings(); app.invalidate(); } })),
    null,
    { label: t('Mouse and Selection...', '마우스와 선택...'), icon: 'mouse', testid: 'select-shape-prefs', onClick: () => app.openSettings('mouse') },
  ];
  const buildToolbar = () => {
    toolbar.style.display = state.toolbar ? '' : 'none';
    toolbar.classList.toggle('labels', app.settings.toolLabels !== false);
    toolbar.replaceChildren();
    const doc = app.doc;
    toolbar.classList.toggle('many', paint.active());
    if (paint.active()) { paint.toolbar(toolbar, toolButton); return; }
    if (points.active() && !points.editing()) { points.toolbar(toolbar, toolButton); return; }
    // Pressing Select when it is already the tool offers its shapes.
    const pick = (name) => (e) => {
      const measuring = Boolean(nav.tool()?.ruler);
      if (measuring) nav.end(true);
      if (name === 'select' && sessionTool.name === 'select' && !measuring) { openMenuBelow(e.currentTarget, shapeItems()); return; }
      sessionTool.name = name;
      app.invalidate();
    };
    if (doc.mode === 'PARTICLE_EDIT') {
      const shaped = option(app.settings, 'selectShape');
      toolbar.append(toolButton('hair-SELECT', { box: 'tool-box', lasso: 'tool-lasso', circle: 'tool-circle' }[shaped] ?? 'tool-select', `${t('Select', '선택')}: ${selectShapes().find(([id]) => id === shaped)?.[1] ?? ''}`, (e) => { if (hairBrush.tool === 'SELECT') { openMenuBelow(e.currentTarget, shapeItems()); return; } hairBrush.tool = 'SELECT'; app.invalidate(); }, hairBrush.tool === 'SELECT'));
      for (const [id, b] of Object.entries(HAIR_BRUSHES)) toolbar.append(toolButton(`hair-${id}`, 'tool-brush', nameOf(b), () => { hairBrush.tool = id; app.invalidate(); }, hairBrush.tool === id));
      return;
    }
    const shape = option(app.settings, 'selectShape');
    const basic = [['select', { box: 'tool-box', lasso: 'tool-lasso', circle: 'tool-circle' }[shape] ?? 'tool-select', `${t('Select', '선택')}: ${selectShapes().find(([id]) => id === shape)?.[1] ?? ''}`], ['cursor', 'tool-cursor', t('3D Cursor', '3D 커서')], ['move', 'tool-move', t('Move', '이동')], ['rotate', 'tool-rotate', t('Rotate', '회전')], ['scale', 'tool-scale', t('Scale', '크기')]];
    if (points.editing()?.type === 'TEXT') { points.toolbar(toolbar, toolButton, pick); return; }
    for (const [n, i, title] of basic) toolbar.append(toolButton(n, i, title, pick(n), !nav.tool()?.ruler && (sessionTool.name === n || (n === 'select' && ['pen', 'draw'].includes(sessionTool.name) && !points.tool()))));
    toolbar.append(toolButton('annotate', 'gp-annotate', t('Annotate (D)', '주석 (D)'), pick('annotate'), !nav.tool()?.ruler && sessionTool.name === 'annotate'));
    if (doc.mode === 'OBJECT') toolbar.append(toolButton('measure', 'tool-measure', t('Measure', '측정'), () => { if (nav.tool()?.ruler) nav.end(true); else nav.start('ruler'); app.invalidate(); }, Boolean(nav.tool()?.ruler)));
    points.toolbar(toolbar, toolButton, pick);
    bones.toolbar(toolbar, toolButton, () => h('div', { className: 'tool-sep' }));
    if (doc.mode === 'EDIT' && activeObject(doc)?.type === 'MESH') {
      toolbar.append(h('div', { className: 'tool-sep' }));
      const opTool = (id, name, iconName) => toolbar.append(toolButton(name, iconName, nameOf(getOp(id)), () => runMeshTool(id)));
      opTool('mesh.extrude_region', 'extrude', 'tool-extrude');
      opTool('mesh.inset', 'inset', 'tool-inset');
      toolbar.append(toolButton('knife', 'tool-knife', t('Knife', '나이프'), () => meshes.tools.knife.start()));
      opTool('mesh.bevel', 'bevel', 'tool-bevel');
      opTool('mesh.loopcut', 'loopcut', 'tool-loopcut');
      opTool('mesh.bisect', 'bisect', 'tool-knife');
      opTool('mesh.spin', 'spin', 'tool-spin');
    }
    meshes.tools.toolButtons(toolbar, toolButton);
  };
  const runMeshTool = (id) => {
    if (id === 'mesh.extrude_region') { extrudeModal(); return; }
    if (id === 'mesh.loopcut') { loopCutAtMouse(); return; }
    app.op(id);
  };
  const extrudeModal = () => {
    const doc = app.doc;
    const obj = activeObject(doc);
    const mesh = obj.data;
    const m = worldMatrix(doc, obj);
    const selected = mesh.selMode === 'face' ? mesh.selF : mesh.faces.map((_, f) => f).filter((f) => mesh.faces[f].every((i) => mesh.selV.includes(i)));
    let normal = [0, 0, 0];
    for (const f of selected) normal = v3.add(normal, faceNormal(mesh, mesh.faces[f]));
    const axis = v3.len(normal) > 1e-6 ? new THREE.Vector3(...v3.norm(normal)).transformDirection(m) : new THREE.Vector3(0, 0, 1);
    if (!app.op('mesh.extrude_region', { offset: 0 })) return;
    startModal('G', { normalAxis: axis, label: t('Extrude', '돌출'), wasNew: true });
  };
  const loopCutAtMouse = () => {
    const obj = activeObject(app.doc);
    const verts = worldVerts(obj);
    let best = null;
    let bestD = Infinity;
    for (const e of edgeMap(obj.data).values()) {
      const [a, b] = [project(verts[e.a]), project(verts[e.b])];
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const k = Math.max(0, Math.min(1, ((mouse.x - a.x) * dx + (mouse.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a.x + dx * k - mouse.x, a.y + dy * k - mouse.y);
      if (d < bestD && e.faces.some((f) => obj.data.faces[f].length === 4)) { best = e; bestD = d; }
    }
    if (best) app.op('mesh.loopcut', { a: best.a, b: best.b, cuts: 1 });
  };

  const buildSidebar = () => {
    sidebar.style.display = state.sidebar ? '' : 'none';
    if (!state.sidebar) return;
    if (app.widgetActive(sidebar)) return;
    const doc = app.doc;
    const obj = activeObject(doc);
    const content = h('div', { className: 'scroll-y' });
    if (doc.mode === 'PARTICLE_EDIT') content.append(hairBrushPanel(app, () => app.invalidate()), ...(strands.active() ? [strands.panel()] : []));
    else if (paint.active()) content.append(...paint.panels());
    content.append(...points.notes.sidebar());
    const own = points.sidebar() ?? boneSide.sidebar(obj);
    if (own) content.append(...own);
    if (obj && !own) {
      const change = (label) => (v, final) => { app.changed(label, final); };
      const items = [];
      if (doc.mode === 'EDIT' && obj.type === 'MESH') {
        const prop = doc.proportional ??= { enabled: false, size: 1, falloff: 'SMOOTH', connected: false };
        content.append(panel('view-proportional', t('Proportional Editing', '비례 편집'), [
          toggle({ value: prop.enabled, label: t('Enabled (O)', '사용 (O)'), testid: 'proportional-on', onChange: (v) => { prop.enabled = v; app.commitSelection(); } }),
          row(t('Size', '크기'), numField({ value: prop.size, step: 0.1, min: 0.001, testid: 'proportional-size', onChange: (v) => { prop.size = v; } })),
          row(t('Falloff', '감쇠'), select({ value: prop.falloff, options: PROPORTIONAL_FALLOFFS, testid: 'proportional-falloff', onChange: (v) => { prop.falloff = v; } })),
          toggle({ value: prop.connected, label: t('Connected Only', '연결된 것만'), onChange: (v) => { prop.connected = v; } }),
        ], { closed: !prop.enabled, icon: 'proportional' }));
        const mesh = obj.data;
        if (mesh.selV.length) {
          const c = selectionCenter(mesh);
          items.push(h('div', { className: 'note-line' }, t('Median', '중앙값')), vecField({
            value: [...c], testid: 'median',
            onChange: (next, final) => { const d = v3.sub(next, selectionCenter(mesh)); for (const i of mesh.selV) mesh.verts[i] = v3.add(mesh.verts[i], d); app.changed(t('Move', '이동'), final); },
          }));
        } else items.push(h('div', { className: 'note-line' }, t('Nothing selected', '선택된 것이 없습니다')));
      } else {
        const loc = vecField({ value: [...obj.location], step: 0.1, testid: 'loc', onChange: (next, final) => { obj.location = next; change('Location')(next, final); } });
        const rot = vecField({ value: [...obj.rotation], step: 1, testid: 'rot', onChange: (next, final) => { obj.rotation = next; change('Rotation')(next, final); } });
        const scl = vecField({ value: [...obj.scale], step: 0.05, testid: 'scale', onChange: (next, final) => { obj.scale = next; change('Scale')(next, final); } });
        items.push(h('div', { className: 'note-line' }, t('Location', '위치')), loc, h('div', { className: 'note-line' }, t('Rotation', '회전')), rot, h('div', { className: 'note-line' }, t('Scale', '크기')), scl);
      }
      content.append(panel('view-item', t('Transform', '트랜스폼'), items, { icon: 'tool-transform' }));
    }
    const camItems = [
      row(t('Distance', '거리'), numField({ value: state.dist, step: 0.5, min: 0.05, onChange: (v) => { state.dist = v; redraw(); } })),
      vecField({ value: [...app.doc.cursor], step: 0.1, onChange: (next, final) => { app.doc.cursor = next; app.changed('3D Cursor', final); } }),
    ];
    content.append(panel('view-view', t('View / 3D Cursor', '뷰 / 3D 커서'), camItems, { closed: true, icon: 'ed-view3d' }));
    content.append(...(app.quads?.panel(area) ?? []));
    content.append(...addonPanelSections(app, 'VIEW_3D'));
    content.classList.add('sidebar-content');
    sidebar.replaceChildren(sideHead({ icon: 'ed-properties', title: t('Sidebar', '사이드바'), side: 'right', testid: 'sidebar-fold', onToggle: () => { state.sidebar = false; update(); redraw(); } }), content);
  };
  const buildAdjust = () => {
    const last = app.ctx.lastOp;
    if (!last || app.widgetActive(adjust)) { if (!last) adjust.replaceChildren(); return; }
    const op = getOp(last.id);
    // The add-on that made it may have been turned off since.
    if (!op) { adjust.replaceChildren(); return; }
    const visible = op.props.filter((p) => !p.hidden);
    if (!visible.length) { adjust.replaceChildren(); return; }
    adjust.style.left = state.toolbar ? `${Math.max(40, paint.active() ? toolbar.offsetWidth + 12 : 0)}px` : '6px';
    adjust.replaceChildren(panel('adjust-last', nameOf(op), propsForm(op, last.props, (values) => app.adjustLast(values)), { closed: true }));
  };

  const update = () => {
    buildToolbar();
    buildSidebar();
    buildAdjust();
    shelf.update();
    points.sync();
    redraw();
    if (headerEl) buildHeaderDynamic();
  };

  // ── Menus
  const opItem = (id, props, label, opts = {}) => {
    const op = getOp(id);
    return { label: label ?? nameOf(op), icon: opts.icon ?? op.icon, shortcut: op.key, op: id, disabled: !app.canRun(id), onClick: () => app.op(id, props) };
  };
  const views = createViewMenus(app, nav, { canvas, state, opItem, start: (mode, options) => startModal(mode, options), openMenuAt: (items) => openMenu(items, rootPoint().x, rootPoint().y), pickTool: (name) => { sessionTool.name = name; app.invalidate(); }, refresh: () => { update(); redraw(); } });
  const objects = objectMenus(app, opItem);
  const physicsMenus = createPhysicsMenus(app, opItem);
  const addItems = () => {
    const prims = ['plane', 'cube', 'circle', 'uv_sphere', 'ico_sphere', 'cylinder', 'cone', 'torus', 'grid', 'monkey'].map((n) => opItem(`mesh.primitive_${n}_add`));
    const extra = addonMenuEntries(app, addonMenuItems(/^VIEW3D_MT_mesh_add$/));
    if (!points.editing()) prims.push(null, meshes.cubeItem(), { label: t('Draw on a Surface', '면 위에 그리기'), icon: 'draw-solid', testid: 'add-draw', items: views.solidItems() });
    if (extra.length) prims.push(null, ...extra);
    if (bones.active()) return bones.addItems();
    if (points.editing()) return points.addItems();
    if (points.hair.active()) return [];
    if (app.doc.mode === 'EDIT') return prims;
    return [
      { label: t('Mesh', '메시'), icon: 'mesh', items: prims },
      { label: t('Curve', '커브'), icon: 'curve', items: ['BEZIER', 'CIRCLE', 'PATH'].map((kind) => opItem('object.curve_add', { kind }, enumName(kind))) },
      { label: t('Surface', '서피스'), icon: 'curve', testid: 'add-surface', items: ['PATCH', 'CYLINDER', 'SPHERE', 'TORUS'].map((kind) => ({ ...opItem('mesh.primitive_nurbs_surface_add', { kind }, enumName(kind)), testid: `add-surface-${kind}` })).concat(null, points.surfaces()) },
      { label: t('Metaball', '메타볼'), icon: 'meta', testid: 'add-metaball', items: points.metaballs() },
      opItem('object.text_add'),
      { label: t('Hair Curves', '헤어 커브'), icon: 'hair', testid: 'add-hair', items: points.hairAdds() },
      ...(getOp('object.pointcloud_random_add') ? [opItem('object.pointcloud_random_add', undefined, undefined, { icon: 'pointcloud' })] : []),
      { label: t('Volume', '볼륨'), icon: 'empty', testid: 'add-volume', items: [{ ...opItem('object.volume_import'), testid: 'add-volume-FILE' }, ...['NOISE', 'SPHERE', 'CONSTANT'].map((kind) => ({ ...opItem('object.volume_add', { kind }, enumName(kind)), testid: `add-volume-${kind}` }))] },
      { label: t('Grease Pencil', '그리스 펜슬'), icon: 'gpencil', testid: 'add-gpencil', items: points.drawingAdds() },
      null,
      opItem('object.armature_add'), opItem('object.lattice_add'),
      { label: t('Collection Instance', '컬렉션 인스턴스'), icon: 'collection', testid: 'add-collection-instance', items: app.doc.collections.filter((c) => c.id !== 'col_root').map((c) => ({ ...opItem('object.collection_instance_add', { collection: c.id }, c.name), testid: `add-instance-${c.name}` })) },
      { label: t('Empty', '엠프티'), icon: 'empty', items: getOp('object.empty_add').props[0].options.filter((x) => x !== 'IMAGE').map((display) => opItem('object.empty_add', { display }, enumName(display))) },
      { label: t('Image', '이미지'), icon: 'image', testid: 'add-image-empty', items: objects.imageItems() },
      opItem('object.speaker_add'),
      null,
      { label: t('Light', '조명'), icon: 'light', items: ['POINT', 'SUN', 'SPOT', 'AREA'].map((kind) => opItem('object.light_add', { kind }, enumName(kind))) },
      { label: t('Light Probe', '라이트 프로브'), icon: 'light', testid: 'add-lightprobe', items: [['SPHERE', 'prim-sphere'], ['PLANE', 'prim-plane'], ['VOLUME', 'lattice']].map(([type, symbol]) => ({ ...opItem('object.lightprobe_add', { type }, enumName(type), { icon: symbol }), testid: `add-lightprobe-${type}` })) },
      opItem('object.camera_add'),
      { label: t('Force Field', '역장'), icon: 'field', items: ['WIND', 'FORCE', 'VORTEX', 'DRAG'].map((kind) => opItem('object.forcefield_add', { kind }, enumName(kind))) },
      ...((own) => (own.length ? [null, ...own] : []))(addonMenuEntries(app, addonMenuItems(/^VIEW3D_MT_add$/))),
    ];
  };
  const viewItems = () => [
    { label: t('Toolbar', '도구 모음'), checked: state.toolbar, shortcut: 'T', onClick: () => { state.toolbar = !state.toolbar; update(); } },
    { label: t('Sidebar', '사이드바'), checked: state.sidebar, shortcut: 'N', onClick: () => { state.sidebar = !state.sidebar; update(); } },
    ...shelf.menuItems(),
    { label: t('Statistics', '통계'), checked: state.stats, onClick: () => { state.stats = !state.stats; redraw(); } },
    null,
    ...views.viewItems(),
    null,
    { label: t('Grid', '격자'), checked: state.grid, onClick: () => { state.grid = !state.grid; redraw(); } },
    { label: t('Modifier Gizmos', '모디파이어 기즈모'), checked: state.treeGizmos !== false, onClick: () => { state.treeGizmos = state.treeGizmos === false; redraw(); } },
    { label: t('Wireframe Overlay', '와이어프레임 오버레이'), checked: state.wire, onClick: () => { state.wire = !state.wire; redraw(); } },
    { label: t('Annotations', '주석'), checked: state.annotations !== false, testid: 'view-show-annotations', onClick: () => { state.annotations = state.annotations === false; redraw(); } },
  ];
  const selectItems = () => {
    if (strands.active()) return strands.selectItems();
    if (bones.active()) return bones.selectItems();
    if (points.active()) return points.selectItems();
    if (app.doc.mode === 'EDIT') {
      return meshes.active() ? meshes.select() : [];
    }
    return [opItem('object.select_all', { action: 'SELECT' }), opItem('object.select_all', { action: 'DESELECT' }, t('Select None', '선택 해제')), opItem('object.select_all', { action: 'INVERT' }, t('Invert', '반전')), ...(app.doc.mode === 'OBJECT' ? objects.selectItems() : [])];
  };
  const algoItem = (id, props, label) => ({ ...opItem(id, props, label), onClick: () => runAlgo(app, id, props) });
  const quick = createSelectionMenu(app, { opItem, addItems });
  // What is selected and what is done most with it come first; with nothing selected there is nothing for the object tools to work on.
  // What is selected and what is done most with it come first; with nothing selected there is nothing for the object tools to work on. The menu keeps
  // to the height of a window: the tools used now and then wait one level down.
  const objectItems = () => (app.doc.selected.length ? [...quick.selected(), null, ...objectTools({ fold: true })] : quick.nothing());
  const objectTools = ({ fold = false } = {}) => {
    const basics = [
      { label: t('Transform', '트랜스폼'), icon: 'tool-transform', items: views.transformItems() },
      { label: t('Clear', '지우기'), icon: 'reset', items: [opItem('object.location_clear'), opItem('object.rotation_clear'), opItem('object.scale_clear'), opItem('object.origin_clear')] },
      { label: t('Apply', '적용'), icon: 'check', items: [opItem('object.transform_apply'), opItem('object.visual_transform_apply'), ...objects.applyItems()] },
      { label: t('Snap', '스냅'), icon: 'snap', items: views.snapItems() }, opItem('view3d.copybuffer'), opItem('view3d.pastebuffer'),
      opItem('object.origin_set'),
    ];
    const copies = [opItem('object.duplicate'), { ...opItem('object.duplicate_move_linked'), onClick: duplicateLinked }, opItem('object.join')];
    const shading = [opItem('object.shade_smooth'), opItem('object.shade_flat')];
    const reshape = [
      opItem('object.convert_mesh'),
      { ...opItem('object.voxel_size_edit'), onClick: () => startVoxelSize() }, opItem('object.voxel_remesh'),
      { ...opItem('object.quadriflow_remesh'), testid: 'menu-quad-remesh', onClick: () => openQuadRemesh(app) },
      ...(activeObject(app.doc)?.type === 'SURFACE' ? [{ label: t('Trims', '트림'), icon: 'curve', items: [algoItem('surface.trim_add', { shape: 'CIRCLE' }, t('Add Circle', '원 추가')), algoItem('surface.trim_add', { shape: 'SQUARE' }, t('Add Square', '사각형 추가')), algoItem('surface.trim_from_curve', { method: 'NEAREST' }, t('From Selected Curve', '선택한 커브로')), algoItem('surface.trim_from_curve', { method: 'PROJECT' }, t('From Selected Curve, Along Its Z', '선택한 커브로, 커브 Z 방향')), null, algoItem('surface.trim_remove')] }] : []),
    ];
    const extras = [
      { label: t('Animation', '애니메이션'), icon: 'keyframe', items: [opItem('anim.keyframe_insert'), opItem('anim.keyframe_delete'), opItem('anim.keyframe_clear'), null, opItem('object.paths_calculate', { start: app.doc.frameStart, end: app.doc.frameEnd }), opItem('object.paths_clear'), opItem('object.onion_set')] },
      { label: t('Instancing', '인스턴싱'), icon: 'duplicate', items: [opItem('object.instancer_set', { mode: 'VERTS' }, t('On Vertices', '꼭짓점에')), opItem('object.instancer_set', { mode: 'FACES' }, t('On Faces', '면에')), opItem('object.instancer_set', { mode: 'NONE' }, t('Off', '끄기')), null, opItem('object.instances_make_real'), opItem('object.duplicates_make_real'), opItem('object.make_dupli_face')] },
      { label: t('Asset', '애셋'), icon: 'bookmark', items: objectAssetItems(app) },
      { label: t('Rigid Body', '강체'), icon: 'physics', items: [opItem('rigidbody.object_add', { type: 'ACTIVE' }, t('Add Active', '활성 추가')), opItem('rigidbody.object_add', { type: 'PASSIVE' }, t('Add Passive', '수동 추가')), opItem('rigidbody.object_remove'), null, ...physicsMenus.rigid()] },
      ...physicsMenus.systems(),
    ];
    const ends = [
      { label: t('Show/Hide', '보이기·숨기기'), icon: 'eye', testid: 'menu-show-hide', items: objects.showItems() }, opItem('object.delete'),
    ];
    if (!fold) return [...basics, null, ...copies, opItem('object.join_shapes'), null, ...objects.objectItems(), null, ...shading, ...reshape, null, ...extras, null, ...ends];
    const more = [opItem('object.join_shapes'), null, ...objects.objectItems(), null, ...reshape, null, ...extras];
    return [...basics, null, ...copies, null, ...shading, null, { label: t('More Tools', '그 밖의 도구'), icon: 'tool', testid: 'menu-more-tools', items: more }, null, ...ends];
  };
  const modeItems = () => (paint.active() ? paint.contextItems() : strands.active() ? strands.contextItems() : bones.active() ? bones.contextItems() : points.active() ? points.contextItems() : meshes.active() ? meshes.context() : null);
  // Every mode's menu ends with the AI, asked about what is selected there.
  const contextItems = () => { const mode = modeItems(); return mode ? [...mode, null, quick.ai()] : objectItems(); };

  // ── Header
  let headerEl = null;
  let headerDyn = null;
  const MODES = () => {
    const o = activeObject(app.doc);
    if (!o) return ['OBJECT'];
    if (o.type === 'MESH') return ['OBJECT', 'EDIT', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', ...(o.particles?.some((s) => s.kind === 'HAIR') ? ['PARTICLE_EDIT'] : [])];
    if (o.type === 'ARMATURE') return ['OBJECT', 'EDIT', 'POSE'];
    if (o.type === 'GPENCIL') return ['OBJECT', 'EDIT', 'SCULPT_GPENCIL', 'PAINT_GPENCIL', 'WEIGHT_GPENCIL', 'VERTEX_GPENCIL'];
    if (isPointType(o.type)) return ['OBJECT', 'EDIT', ...(o.type === 'CURVES' ? ['SCULPT_CURVES'] : [])];
    return ['OBJECT'];
  };
  const toggleProportional = () => {
    views.flipProportional();
    buildHeaderDynamic();
  };
  const buildHeaderDynamic = () => {
    if (!headerDyn) return;
    if (headerDyn.contains(headerDyn.ownerDocument.activeElement) && headerDyn.ownerDocument.activeElement?.tagName === 'SELECT') return;
    const doc = app.doc;
    const editing = doc.mode === 'EDIT' && activeObject(doc)?.type === 'MESH';
    replace(headerDyn,
      select({ value: doc.mode, options: MODES(), testid: 'mode-select', onChange: (mode) => app.op('object.mode_set', { mode }) }),
      editing ? h('span', { className: 'hdr-group' }, [['vert', 'VERT', 'V', t('Vertex', '꼭짓점')], ['edge', 'EDGE', 'E', t('Edge', '엣지')], ['face', 'FACE', 'F', t('Face', '면')]].map(([m, type, l, title]) => h('button', { type: 'button', className: `hdr-btn${activeObject(doc).data.selMode === m ? ' on' : ''}`, title, dataset: { testid: `select-mode-${m}` }, onClick: () => app.op('mesh.select_mode', { type }) }, l))) : null,
      strands.active() ? strands.modeButtons() : null,
      menuTitle(t('View', '뷰'), viewItems, 'menu-view'),
      paint.active() ? paint.titles() : points.hair.active() && !selectItems().length ? null : menuTitle(t('Select', '선택'), selectItems, 'menu-select'),
      paint.active() || strands.active() || ((points.active() || bones.active()) && !addItems().length) ? null : menuTitle(t('Add', '추가'), addItems, 'menu-add'),
      paint.active() ? null : strands.active() ? menuTitle(t('Hair', '헤어'), () => strands.mainItems(), 'menu-object') : bones.active() ? menuTitle(bones.title(), () => [...bones.mainItems(), ...toolMenu(app)], 'menu-object') : points.active() ? menuTitle(points.title(), () => points.mainItems(), 'menu-object') : menuTitle(editing ? t('Mesh', '메시') : t('Object', '오브젝트'), () => [...(editing ? meshes.menu() : objectTools()), ...points.objectItems(), ...toolMenu(app)], 'menu-object'),
      h('span', { className: 'hdr-fill' }),
      h('button', { type: 'button', className: `hdr-btn${(doc.orientation ?? 'GLOBAL') !== 'GLOBAL' ? ' on' : ''}`, title: `${t('Transform Orientation', '트랜스폼 방향')}: ${enumName(doc.orientation ?? 'GLOBAL')} (,)`, dataset: { testid: 'orientation' }, onClick: (e) => openMenuBelow(e.currentTarget, views.orientationItems()) }, icon('orientation', 14)),
      h('button', { type: 'button', className: `hdr-btn${(doc.pivot ?? 'MEDIAN_POINT') !== 'MEDIAN_POINT' ? ' on' : ''}`, title: `${t('Pivot Point', '피벗')}: ${enumName(doc.pivot ?? 'MEDIAN_POINT')} (.)`, dataset: { testid: 'pivot-button' }, onClick: (e) => openMenuBelow(e.currentTarget, views.pivotItems()) }, icon('pivot', 14)),
      h('button', { type: 'button', className: `hdr-btn${doc.snap?.enabled ? ' on' : ''}`, title: t('Snap (Shift+Tab)', '스냅 (Shift+Tab)'), dataset: { testid: 'snap-toggle' }, onClick: () => { app.op('view3d.toggle_snap'); buildHeaderDynamic(); } }, icon('snap', 14)),
      h('button', { type: 'button', className: 'hdr-btn', title: t('Snap To', '스냅 대상'), dataset: { testid: 'snap-target' }, onClick: (e) => openMenuBelow(e.currentTarget, [['INCREMENT', t('Increment', '증분')], ['VERTEX', t('Vertex', '꼭짓점')], ['EDGE', t('Edge', '엣지')], ['FACE', t('Face', '면')], ['CENTER', t('Object Center', '오브젝트 중심')]].map(([target, label]) => ({ label, checked: (doc.snap?.target ?? 'INCREMENT') === target, testid: `snap-${target}`, onClick: () => { app.op('view3d.snap_target', { target }); buildHeaderDynamic(); } }))) }, icon('down', 9)),
      editing ? h('button', { type: 'button', className: 'hdr-btn', title: t('Knife (K)', '나이프 (K)'), dataset: { testid: 'knife-tool' }, onClick: () => meshes.tools.knife.start() }, icon('tool-knife', 14)) : null,
      doc.mode === 'OBJECT' || editing || strands.active() || points.anySelected() != null ? h('button', { type: 'button', className: `hdr-btn${views.proportionalOn() ? ' on' : ''}`, title: t('Proportional Editing (O)', '비례 편집 (O)'), dataset: { testid: 'proportional-toggle' }, onClick: () => toggleProportional() }, icon('proportional', 14)) : null,
      views.proportionalOn() ? h('button', { type: 'button', className: 'hdr-btn', title: t('Falloff', '감쇠'), dataset: { testid: 'falloff-menu' }, onClick: (e) => openMenuBelow(e.currentTarget, views.falloffItems()) }, icon('down', 9)) : null,
      h('button', { type: 'button', className: `hdr-btn${state.xray ? ' on' : ''}`, title: t('X-Ray (Alt+Z)', 'X-레이 (Alt+Z)'), dataset: { testid: 'xray' }, onClick: () => { state.xray = !state.xray; buildHeaderDynamic(); redraw(); } }, icon('xray', 14)),
      h('button', { type: 'button', className: `hdr-btn${state.grid ? ' on' : ''}`, title: t('Grid', '격자'), onClick: () => { state.grid = !state.grid; buildHeaderDynamic(); redraw(); } }, icon('grid', 14)),
      h('span', { className: 'hdr-group' }, SHADINGS.map(([id, name, en, ko]) => h('button', { type: 'button', className: `hdr-btn${state.shading === id ? ' on' : ''}`, title: t(en, ko), dataset: { testid: `shading-${id}` }, onClick: () => { state.shading = id; buildHeaderDynamic(); redraw(); } }, icon(name, 14)))),
    );
    foldHeader(headerEl, headerDyn, views.headerItems);
  };
  const header = (hdr) => {
    headerEl = hdr;
    headerDyn = h('span', { className: 'scroll' });
    hdr.append(headerDyn);
    buildHeaderDynamic();
  };

  /** While a transform runs the wheel is its own: how far a proportional one reaches, how many bones follow. */
  canvas.addEventListener('wheel', (e) => {
    if (!transforms.wheel(e, wheel.read(e).notches, wheel.steps)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { passive: false, capture: true });

  // ── Keys
  const NUMPAD = { Numpad1: [0, 0, 180, 0], Numpad3: [90, 0, -90, 0], Numpad7: [0, 89.99, 0, -89.99] };
  let pie = null;
  const closePie = () => { pie?.remove(); pie = null; };
  const openPie = () => {
    closePie();
    const places = [[0, -62], [84, 0], [0, 62], [-84, 0]];
    const choices = [['SOLID', 'solid', t('Solid', '솔리드')], ['MATERIAL', 'shaded', t('Material', '재질')], ['RENDERED', 'rendered', t('Rendered', '렌더')], ['WIRE', 'wire', t('Wireframe', '와이어프레임')]];
    pie = h('div', { className: 'pie', dataset: { testid: 'shading-pie' }, style: { left: `${mouse.x}px`, top: `${mouse.y}px` } },
      h('span', { className: 'pie-center' }),
      choices.map(([id, name, label], i) => h('button', {
        type: 'button', className: `pie-item${state.shading === id ? ' on' : ''}`, dataset: { testid: `pie-${id}` }, style: { left: `${places[i][0]}px`, top: `${places[i][1]}px` },
        onClick: () => { state.shading = id; closePie(); buildHeaderDynamic(); redraw(); },
      }, icon(name, 14), label)));
    root.append(pie);
  };
  canvas.addEventListener('pointerdown', () => closePie(), true);
  const onKey = (e) => {
    if (pie && e.key === 'Escape') { closePie(); return true; }
    if (!transforms.modal() && meshes.tools.grabKey(e)) return true;
    const doc = app.doc;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (transforms.onKey(e, key) || nav.onKey(e, key)) return true;
    if (bones.busy()) return bones.onKey(e, key);
    if (points.busy() || (points.editing()?.type === 'TEXT' && !points.busy())) return points.onKey(e, key);
    if (views.onKey(e, key)) return true;
    if (NUMPAD[e.code]) { const [y, p, y2, p2] = NUMPAD[e.code]; if (e.ctrlKey) glideView(y2, p2); else glideView(y, p); return true; }
    if (e.code === 'Numpad5') { nav.onAxis(null); state.persp = !state.persp; redraw(); return true; }
    if (e.code === 'Numpad0') { state.camView = !state.camView; redraw(); return true; }
    if (e.code === 'NumpadDecimal') { frameSelected(); return true; }
    if (e.key === 'Home') { frameAll(); return true; }
    if (circle) { if (['Escape', 'Enter', 'c'].includes(key)) { endCircle(); rightRole = null; } else if (key === '[' || key === ']') resizeCircle(key === '[' ? 0.88 : 1.14); return true; }
    if (boxOnce && key === 'Escape') { endBoxOnce(); return true; }
    if (paint.onKey(e, key)) return true;
    if (strands.active() ? strands.onKey(e, key) : bones.active() ? bones.onKey(e, key) : points.active() && points.onKey(e, key)) return true;
    if ((doc.mode === 'OBJECT' || doc.mode === 'EDIT') && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (key === 'b') { startBoxOnce(); return true; }
      if (key === 'c') { startCircle(); return true; }
      if (key === 'w') { openMenu(contextItems(), rootPoint().x, rootPoint().y); return true; }
    }
    if (key === 'z' && !e.ctrlKey && !e.altKey && !e.shiftKey) { if (pie) closePie(); else openPie(); return true; }
    if (key === 'k' && ['OBJECT', 'POSE'].includes(app.doc.mode) && !e.ctrlKey && !e.altKey) { if (e.shiftKey) app.askActiveKeyingSet?.(); else app.op('anim.keyframe_insert_menu', { always_prompt: true }); return true; }
    if (key === 'n'&& !e.ctrlKey) { state.sidebar = !state.sidebar; update(); return true; }
    if (key === 't' && !e.ctrlKey && doc.mode === 'OBJECT') { state.toolbar = !state.toolbar; update(); return true; }
    if (key === 'z' && e.altKey) { state.xray = !state.xray; buildHeaderDynamic(); redraw(); return true; }
    if (key === 'Tab' && e.ctrlKey && doc.mode !== 'EDIT') {
      if (app.canRun('object.posemode_toggle')) app.op('object.posemode_toggle'); else if (app.canRun('view3d.object_mode_pie_or_toggle')) app.op('view3d.object_mode_pie_or_toggle');
      return true;
    }
    if (key === 'q' && e.altKey && !e.ctrlKey && !e.shiftKey) { transferModeAtMouse(); return true; }
    if (key === 'Tab') {
      if (app.canRun('object.editmode_toggle')) app.op('object.editmode_toggle');
      return true;
    }
    if (inPaint()) {
      if (key === '[') { scaleBrush(0.9); return true; }
      if (key === ']') { scaleBrush(1.1); return true; }
      return false;
    }
    // Pose mode keys the bones with I (Alt+I is held back: deleting bone keys is done in the Dope Sheet).
    if (doc.mode === 'POSE' && key === 'i' && !e.ctrlKey && !e.shiftKey) {
      if (!e.altKey && app.canRun('anim.keyframe_insert')) app.op('anim.keyframe_insert');
      return true;
    }
    if (doc.mode !== 'OBJECT' && doc.mode !== 'EDIT') return false;
    const editing = doc.mode === 'EDIT' && activeObject(doc)?.type === 'MESH';
    const plain = !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (plain && key === 'g') { startModal('G'); return true; }
    if (plain && key === 'r') { startModal('R'); return true; }
    if (plain && key === 's') { startModal('S'); return true; }
    if (key === 'a' && e.shiftKey) { openMenu(addItems(), e.clientX ?? rootPoint().x, rootPoint().y); return true; }
    if (key === 'a' && !e.ctrlKey) { app.op(editing ? 'mesh.select_all' : 'object.select_all', { action: e.altKey ? 'DESELECT' : 'SELECT' }); return true; }
    if (key === 'i' && e.ctrlKey && (editing || doc.mode === 'OBJECT')) { app.op(editing ? 'mesh.select_all' : 'object.select_all', { action: 'INVERT' }); return true; }
    if (editing) {
      if (meshes.onKey(e, key)) return true;
      if (plain && ['1', '2', '3'].includes(key)) { app.op('mesh.select_mode', { type: { 1: 'VERT', 2: 'EDGE', 3: 'FACE' }[key] }); return true; }
      if (plain && key === 'e') { extrudeModal(); return true; }
      if (plain && key === 'o') { toggleProportional(); return true; }
      if (plain && key === 'u') { app.op('uv.unwrap'); return true; }
      if (plain && key === 'i') { app.op('mesh.inset'); return true; }
      if (plain && key === 'f') { app.op('mesh.edge_face_add'); return true; }
      if (plain && key === 'p') { app.op('mesh.separate'); return true; }
      if (key === 'b' && e.ctrlKey) { app.op('mesh.bevel'); return true; }
      if (key === 'r' && e.ctrlKey) { loopCutAtMouse(); return true; }
      if (key === 'd' && e.shiftKey) { app.op('mesh.duplicate'); startModal('G', { wasNew: true }); return true; }
      if (key === 'l' && e.ctrlKey) { app.op('mesh.select_linked'); return true; }
      if (key === 'n' && e.shiftKey) { app.op('mesh.normals_make_consistent'); return true; }
      const asked = { h: objects.hookItems, g: objects.groupItems }[key];
      if (asked && e.ctrlKey && !e.shiftKey && !e.altKey) { openMenu(asked(), rootPoint().x, rootPoint().y); return true; }
      if (key === 'p' && e.ctrlKey) { if (app.canRun('object.vertex_parent_set')) app.op('object.vertex_parent_set'); return true; }
      return false;
    }
    if (plain && (key === 'x' || key === 'Delete')) { if (app.canRun('object.delete')) app.op('object.delete'); return true; }
    if (plain && key === 'h') { if (app.canRun('object.hide_view_set')) app.op('object.hide_view_set'); return true; }
    if (key === 'h' && e.shiftKey && !e.ctrlKey && !e.altKey) { if (app.canRun('object.hide_view_set')) app.op('object.hide_view_set', { unselected: true }); return true; }
    if (key === 'h' && e.altKey) { app.op('object.hide_view_clear'); return true; }
    if (plain && key === 'i') { if (app.canRun('anim.keyframe_insert')) app.op('anim.keyframe_insert'); return true; }
    if (key === 'i' && e.altKey) { if (app.canRun('anim.keyframe_delete')) app.op('anim.keyframe_delete'); return true; }
    if (key === 'g' && e.altKey) { if (app.canRun('object.location_clear')) app.op('object.location_clear'); return true; }
    if (key === 'r' && e.altKey) { if (app.canRun('object.rotation_clear')) app.op('object.rotation_clear'); return true; }
    if (key === 's' && e.altKey) { if (app.canRun('object.scale_clear')) app.op('object.scale_clear'); return true; }
    if (key === 'd' && e.shiftKey) { if (app.canRun('object.duplicate')) { app.op('object.duplicate'); startModal('G', { wasNew: true }); } return true; }
    if (key === 'j' && e.ctrlKey) { if (app.canRun('object.join')) app.op('object.join'); return true; }
    if (objectKey(e, key)) return true;
    if (key === 'a' && e.ctrlKey) { if (app.canRun('object.transform_apply')) app.op('object.transform_apply'); return true; }
    if (plain && key === 'm') { if (app.doc.selected.length) openMenu(objects.perCollection('collection.move_objects'), rootPoint().x, rootPoint().y); return true; }
    return false;
  };
  /** Goes on in the same mode with the object under the pointer, which lights up for a moment. */
  const transferModeAtMouse = () => {
    const to = pickObject(mouse.x, mouse.y);
    if (!to || !app.canRun('object.transfer_mode')) return;
    app.ctx.flash = (obj) => {
      const mesh = sync.items.get(obj.id)?.mesh;
      if (!mesh) return;
      const glow = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: COLORS.active ?? 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
      glow.matrixAutoUpdate = false;
      glow.matrix.fromArray(worldMatrix(app.doc, obj).elements);
      glow.raycast = () => {};
      scene.add(glow);
      setTimeout(() => { scene.remove(glow); glow.material.dispose(); redraw(); }, 250);
    };
    app.op('object.transfer_mode', { object: to.id ?? to });
    app.ctx.flash = null;
  };
  const startVoxelSize = () => { const obj = activeObject(app.doc); if (obj?.type === 'MESH') editVoxelSize(app, { root, scene, camera, redraw, obj }); };
  const duplicateLinked = () => { if (app.canRun('object.duplicate_move_linked') && app.op('object.duplicate_move_linked')) startModal('G', { wasNew: true }); };
  /** The keys of the object tools beyond moving, hiding and deleting; those with several ways open a menu at the pointer. */
  const objectKey = (e, key) => {
    const ask = (items) => { if (items.length) openMenu(items, rootPoint().x, rootPoint().y); return true; };
    const go = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
    const held = `${e.ctrlKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}`;
    const digit = /^Digit(\d)$/.exec(e.code)?.[1];
    if (digit) {
      if (held === 'C' && digit <= 5) return go('object.subdivision_set', { level: Number(digit) });
      // The number keys leave one collection showing, with Shift they switch one, with Alt they count on from ten.
      const n = (Number(digit) || 10) + (e.altKey ? 10 : 0);
      return !e.ctrlKey && n < numberedCollections(app.doc).length ? go('object.hide_collection', { collection_index: n, extend: e.shiftKey }) : false;
    }
    if (held === 'C' && e.code === 'NumpadAdd') return go('object.select_more');
    if (held === 'C' && e.code === 'NumpadSubtract') return go('object.select_less');
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') return !held || held === 'S' ? go('object.select_hierarchy', { direction: e.code === 'BracketLeft' ? 'PARENT' : 'CHILD', extend: held === 'S' }) : false;
    switch (`${held}+${key}`) {
      case 'C+p': return app.canRun('object.parent_set') ? ask(objects.parentItems()) : true;
      case 'A+p': return app.canRun('object.parent_clear') ? ask(objects.unparentItems()) : true;
      case 'A+o': return go('object.origin_clear');
      case 'S+g': return app.canRun('object.select_grouped') ? ask(objects.grouped()) : true;
      case 'S+l': return app.canRun('object.select_linked') ? ask(objects.linked()) : true;
      case 'C+l': return app.canRun('object.make_links_data') ? ask(objects.linkDataItems()) : true;
      case 'CS+m': return go('object.select_mirror');
      case 'S+m': return app.doc.selected.length ? ask(objects.perCollection('object.collection_link')) : true;
      case 'CS+c': return app.canRun('object.constraint_add_with_targets') ? ask(objects.each('object.constraint_add_with_targets', 'type', { icon: 'constraint' })) : true;
      case 'A+d': duplicateLinked(); return true;
      default: return false;
    }
  };
  const rootPoint = () => { const r = root.getBoundingClientRect(); return { x: r.left + mouse.x, y: r.top + mouse.y }; };

  const resizeObserver = new ResizeObserver(() => redraw());
  resizeObserver.observe(root);

  const editor = {
    header,
    update,
    onKey,
    frame() { if (dirty) draw(); },
    redraw,
    dispose() {
      resizeObserver.disconnect();
      transforms.dispose();
      nav.dispose();
      treeGizmos.dispose();
      points.dispose();
      bones.dispose();
      meshes.dispose();
      paint.dispose();
      clearCage();
      depths.dispose();
      wheel.dispose();
      for (const [type, fn] of Object.entries(beyond)) outer.removeEventListener(type, fn, true);
      Object.values(cageMats).forEach((m) => m.dispose());
      realtime?.dispose();
      effects?.dispose();
      traced?.dispose();
      camView.dispose();
      sync.dispose();
      environment?.dispose();
      pmrem.dispose();
      look.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      root.remove();
    },
    // For tests and scripts.
    api: {
      knife: () => meshes.tools.knife.state(), points, meshes, nav, transforms, bones, paint,
      gridInfo: () => ({ spacing: gridSpacing, major: gridSpacing * 5, plane: gridPlane, lines: grid.children.reduce((sum, c) => sum + c.geometry.attributes.position.count / 2, 0), behind: !gridMaterial.depthTest && !gridMaterial.depthWrite && grid.children.every((c) => c.renderOrder < 0) }),
      traced: () => traced, pathGroup, state, sync, startModal, setView, frameAll, frameSelected, ownGizmos: () => transforms.ownGizmos(), project: (p) => { endAnim(); updateCamera(); return project(p); }, glideView, regionSelect, pickObjects, animating: () => Boolean(anim), circling: () => circle, setTool: (name) => { if (name === 'measure') { nav.start('ruler'); app.invalidate(); return; } if (nav.tool()?.ruler) nav.end(true); sessionTool.name = name; app.invalidate(); }, tool: sessionTool, confirmModal, cancelModal, modal: () => transforms.modal(), setMouse: (x, y) => { away = null; mouse = { x, y }; }, renderer, camera: () => camera, draw, scene,
      capture: () => { draw(); return canvas.toDataURL('image/png'); }, grab, shoot, root: () => root, width: () => size().w, shelf,
    },
  };
  update();
  void allOps; void MODIFIERS; void button;
  return editor;
}
