// The Edit Mode tools that take the pointer over: the knife, a loop cut that shows where it will go, values that follow the pointer, building
// polygon by polygon, and drawing a cube in a box. Each ends in one operator with its settings written out, so that it can be repeated.
import * as THREE from 'three';
import { activeObject } from '../core/doc.js';
import { v3 } from '../core/mesh.js';
import { edgeRing } from '../core/meshops.js';
import { getOp } from '../core/ops.js';
import { nameOf, t } from './i18n.js';
import { parseNumber } from './dom.js';

const KNIFE_REACH = 12;
const V = (p) => new THREE.Vector3(p[0], p[1], p[2]);
const line = (a, b, style = '') => `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${style}/>`;
const dot = (p, style, r = 3) => `<circle cx="${p.x}" cy="${p.y}" r="${r}" ${style}/>`;

/** `tools`: object() (the mesh being edited), under(obj, x, y, kinds, reach), onFace(obj, x, y), viewNow(), overlay(id, body) → svg. */
export function registerTools(app, view, tools) {
  const { root, canvas, project } = view;
  const { object, under, onFace, viewNow } = tools;
  const knifeEl = tools.overlay('knife-line', '<g></g>');
  const hintEl = tools.overlay('mesh-hint', '<g></g>');
  root.append(knifeEl, hintEl);
  const show = (el, body) => { el.style.display = body ? 'block' : 'none'; el.firstElementChild.innerHTML = body ?? ''; };
  const at = (p) => project(p);
  const ready = (cursor, text) => { canvas.style.cursor = cursor; app.status(text); };
  const end = () => { canvas.style.cursor = ''; app.status(''); };
  const middle = () => V(view.middle());

  // ─────────────── the knife
  let knife = null;
  const KNIFE_HELP = () => t('Knife: click along the cut. Enter or Space cuts, E starts a new line, Shift the middle of an edge, Ctrl no snapping, A fixed angles, C cuts through, Esc cancels', '나이프: 자를 곳을 차례로 누릅니다. Enter·스페이스로 자르기, E 새 선, Shift 엣지 중간, Ctrl 스냅 끄기, A 각도 고정, C 관통, Esc 취소');
  /** Where a click would put the next point: on a vertex, on an edge, on the surface, or in the empty space beside it. */
  const knifeSpot = (p, e) => {
    const obj = object();
    const verts = view.worldVerts(obj);
    let [x, y] = [p.x, p.y];
    const last = knife.lines.at(-1)?.at(-1);
    if (knife.angles && last) {
      const from = at(last);
      const turn = Math.round(Math.atan2(y - from.y, x - from.x) / (Math.PI / 6)) * (Math.PI / 6);
      const far = Math.hypot(x - from.x, y - from.y) * Math.cos(Math.atan2(y - from.y, x - from.x) - turn);
      [x, y] = [from.x + Math.cos(turn) * far, from.y + Math.sin(turn) * far];
    }
    if (!e.ctrlKey) {
      const hit = under(obj, x, y, ['vert', 'edge'], KNIFE_REACH);
      if (hit?.vert != null && !knife.angles) return { point: verts[hit.vert], on: 'vert' };
      if (hit?.edge) {
        const [a, b] = [verts[hit.edge.a], verts[hit.edge.b]];
        if (e.shiftKey) return { point: v3.lerp(a, b, 0.5), on: 'edge' };
        const near = new THREE.Vector3();
        view.cast(x, y).ray.distanceSqToSegment(V(a), V(b), null, near);
        return { point: near.toArray(), on: 'edge' };
      }
    }
    const face = onFace(obj, x, y);
    return face ? { point: face.at, on: 'face' } : { point: view.plane(x, y, middle()).toArray(), on: null };
  };
  const drawKnife = () => {
    if (!knife) { show(knifeEl, null); return; }
    const red = 'stroke="#ff5a5a" stroke-width="2"';
    let body = knife.lines.map((points) => points.slice(1).map((p, i) => line(at(points[i]), at(p), red)).join('') + points.map((p) => dot(at(p), 'fill="#ff5a5a"')).join('')).join('');
    const { spot } = knife;
    const last = knife.lines.at(-1)?.at(-1);
    if (spot) {
      if (last) body += line(at(last), at(spot.point), `${red} stroke-dasharray="5 4"`);
      body += dot(at(spot.point), spot.on === 'vert' ? 'fill="#ffd23f"' : spot.on === 'edge' ? 'fill="#52e08a"' : 'fill="none" stroke="#ffffff"', spot.on ? 4.5 : 3.5);
    }
    show(knifeEl, body || ' ');
  };
  const startKnife = ({ onlySelected = false } = {}) => {
    if (!object()) return;
    stop();
    knife = { lines: [[]], through: onlySelected, onlySelected, angles: false, spot: null, keys: {} };
    ready('crosshair', KNIFE_HELP());
    drawKnife();
  };
  const endKnife = (apply) => {
    if (!knife) return;
    const { lines, through, onlySelected } = knife;
    knife = null;
    end();
    drawKnife();
    const path = lines.filter((l) => l.length > 1);
    if (!apply || !path.length) return;
    if (!app.op('mesh.knife_tool', { path, view: viewNow(), use_occlude_geometry: !through, only_selected: onlySelected })) app.status(t('The line crosses no face', '선이 면을 지나지 않습니다'));
    view.redraw();
  };
  const knifeKey = (e, key) => {
    if (e.key === 'Enter' || e.key === ' ') endKnife(true);
    else if (e.key === 'Escape') endKnife(false);
    else if (key === 'c' || key === 'z') { if (key === 'z' && (e.ctrlKey || e.metaKey)) { const l = knife.lines.at(-1); if (l.length) l.pop(); else if (knife.lines.length > 1) knife.lines.pop(); } else { knife.through = !knife.through; app.status(knife.through ? t('Cutting through to the far side', '뒤쪽까지 관통해 자릅니다') : t('Cutting only what is seen', '보이는 면만 자릅니다')); } } else if (key === 'e') { if (knife.lines.at(-1).length) knife.lines.push([]); } else if (key === 'a') { knife.angles = !knife.angles; app.status(knife.angles ? t('Angles fixed to 30° steps', '각도를 30° 단위로 고정') : KNIFE_HELP()); }
    if (knife) drawKnife();
    return true;
  };

  // ─────────────── a value that follows the pointer, with the result shown as it goes
  let live = null;
  /** What changes is the mesh itself; it goes back before the operator runs for good, so that there is one step to undo. */
  const putBack = () => { const obj = activeObject(app.doc); if (obj) obj.data = structuredClone(live.before); };
  const liveProps = () => ({ ...live.given, ...live.props(live.value) });
  const tryLive = () => {
    live.waiting = false;
    putBack();
    const op = getOp(live.id);
    const defaults = Object.fromEntries((op.props ?? []).map((p) => [p.name, typeof p.def === 'function' ? p.def() : structuredClone(p.def)]));
    op.exec({ ...app.ctx, problem: null }, { ...defaults, ...liveProps() });
    app.touch();
    view.redraw();
  };
  const trackLive = () => {
    const m = view.mouse();
    const typed = live.typed === '' ? null : parseNumber(live.typed);
    live.value = typed != null && Number.isFinite(typed) ? typed : live.read(m);
    app.status(`${live.label}: ${live.typed || live.value.toFixed(3)}   [Enter ${t('confirm', '확정')} · Esc ${t('cancel', '취소')}]`);
    if (!live.waiting) { live.waiting = true; requestAnimationFrame(() => { if (live) tryLive(); }); }
  };
  const startLive = (spec) => {
    const obj = object();
    if (!obj || !app.canRun(spec.id)) return false;
    stop();
    live = { given: {}, props: (value) => ({ value }), typed: '', value: 0, ...spec, before: structuredClone(obj.data), start: { ...view.mouse() } };
    trackLive();
    return true;
  };
  const endLive = (keep) => {
    if (!live) return;
    putBack();
    const [id, props] = [live.id, liveProps()];
    live = null;
    app.status('');
    app.touch();
    if (keep) app.op(id, props);
    view.redraw();
  };
  /** A distance: along `along` (a world direction) or, without one, by how far the pointer goes sideways. */
  const slideValue = ({ along = null, ...spec }) => startLive({
    ...spec,
    read: (m) => {
      const c = middle();
      if (along) {
        const [from, to] = [project(c.toArray()), project(c.clone().add(along).toArray())];
        const [dx, dy] = [to.x - from.x, to.y - from.y];
        const size = dx * dx + dy * dy;
        if (size > 25) return ((m.x - live.start.x) * dx + (m.y - live.start.y) * dy) / size;
      }
      return (m.x - live.start.x) * view.pixel(c);
    },
  });
  const slideFactor = (id, label) => startLive({ id, label, read: (m) => Math.min(0.99, Math.max(0.01, 0.25 + (m.x - live.start.x) / 300)) });

  // ─────────────── loop cut: hovering shows it, the wheel sets how many
  let loop = null;
  const drawLoop = () => {
    const obj = loop && object();
    if (!obj || !loop.edge) { show(hintEl, null); return; }
    const { quads } = edgeRing(obj.data, loop.edge.a, loop.edge.b);
    const verts = view.worldVerts(obj);
    let body = '';
    for (const [f, i] of quads) {
      const c = (k) => verts[obj.data.faces[f][(i + k) % 4]];
      for (let k = 1; k <= loop.cuts; k++) { const s = k / (loop.cuts + 1); body += line(at(v3.lerp(c(0), c(1), s)), at(v3.lerp(c(3), c(2), s)), 'stroke="#ffd23f" stroke-width="2"'); }
    }
    show(hintEl, body);
  };
  const loopStatus = () => app.status(t(`Loop Cut: ${loop.cuts} cut(s) — wheel or Page Up/Down changes it, click places it, Esc cancels`, `루프 컷: ${loop.cuts}줄 — 휠이나 Page Up/Down 으로 조절, 클릭하면 자르기, Esc 취소`));
  const hoverLoop = (p) => {
    const obj = object();
    const hit = under(obj, p.x, p.y, ['edge'], 90);
    loop.edge = hit && hit.edge.faces.some((f) => obj.data.faces[f].length === 4) ? hit.edge : null;
    drawLoop();
  };
  const loopCutSlide = () => { if (!object()) return; stop(); loop = { cuts: 1, edge: null }; canvas.style.cursor = 'crosshair'; loopStatus(); hoverLoop(view.mouse()); };
  const endLoop = (place) => {
    const { edge, cuts } = loop;
    loop = null;
    end();
    show(hintEl, null);
    if (!place || !edge || !app.op('mesh.loopcut_slide', { a: edge.a, b: edge.b, number_cuts: cuts })) return;
    if (cuts === 1) view.startModal('EDGESLIDE', { wasNew: false, label: t('Loop Cut and Slide', '루프 컷 후 밀기') });
  };
  const countLoop = (by) => { loop.cuts = Math.max(1, Math.min(100, loop.cuts + by)); loopStatus(); drawLoop(); };

  // ─────────────── poly build
  const building = () => view.tool.name === 'polybuild' && Boolean(object());
  /** A vertex right under the pointer, the edge near it, or else the nearest vertex about. */
  const buildOn = (obj, p) => under(obj, p.x, p.y, ['vert'], 14) ?? under(obj, p.x, p.y, ['edge'], 60) ?? under(obj, p.x, p.y, ['vert'], 60);
  const buildSpot = (p) => {
    const obj = object();
    const hit = buildOn(obj, p) ?? under(obj, p.x, p.y, ['face']);
    const through = hit?.vert != null ? V(view.worldVerts(obj)[hit.vert]) : hit?.edge ? V(v3.lerp(...['a', 'b'].map((k) => view.worldVerts(obj)[hit.edge[k]]), 0.5)) : middle();
    return { vert: hit?.vert ?? -1, a: hit?.edge?.a ?? -1, b: hit?.edge?.b ?? -1, face: hit?.face ?? -1, location: view.plane(p.x, p.y, through).toArray() };
  };
  const drawBuild = () => {
    if (!building()) return;
    const obj = object();
    const p = view.mouse();
    const hit = buildOn(obj, p);
    const verts = view.worldVerts(obj);
    show(hintEl, hit?.vert != null ? dot(at(verts[hit.vert]), 'fill="none" stroke="#ffd23f" stroke-width="2"', 6) : hit?.edge ? line(at(verts[hit.edge.a]), at(verts[hit.edge.b]), 'stroke="#ffd23f" stroke-width="3"') : null);
  };
  const BUILD_HELP = () => t('Poly Build: drag an edge or vertex to extrude, Ctrl click adds a face, Shift click deletes, Ctrl Shift click dissolves, D splits, Esc ends', '폴리 빌드: 엣지나 꼭짓점을 끌면 돌출, Ctrl 클릭 면 추가, Shift 클릭 지우기, Ctrl Shift 클릭 용해, D 나누기, Esc 끝내기');
  const buildDown = (e, p) => {
    const spot = buildSpot(p);
    const onto = spot.vert >= 0 || spot.a >= 0;
    const gone = e.ctrlKey && e.shiftKey ? 'dissolve_at_cursor' : e.shiftKey ? 'delete_at_cursor' : null;
    if (gone) { app.op(`mesh.polybuild_${gone}`, spot); return; }
    const id = e.ctrlKey ? 'face_at_cursor_move' : spot.vert >= 0 ? 'transform_at_cursor_move' : 'extrude_at_cursor_move';
    if (!e.ctrlKey && !onto) return;
    if (app.op(`mesh.polybuild_${id}`, spot)) { canvas.setPointerCapture(e.pointerId); view.startModal('G', { release: true, wasNew: false }); }
  };

  // ─────────────── a cube by its base and height
  let box = null;
  const boxing = () => view.tool.name === 'addcube' && (app.doc.mode === 'OBJECT' || Boolean(object()));
  const planeHit = (p, origin, normal) => { const out = new THREE.Vector3(); return view.cast(p.x, p.y).ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin), out) ? out : null; };
  /** The base lies on the surface under the pointer, or on the ground. */
  const boxDown = (e, p) => {
    const hit = view.hitScene(p.x, p.y);
    const normal = hit ? hit.normal.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const from = hit?.point.clone() ?? planeHit(p, new THREE.Vector3(0, 0, 0), normal);
    if (!from) return;
    const across = new THREE.Vector3().crossVectors(Math.abs(normal.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0), normal).normalize();
    box = { from, to: from.clone(), normal, across, along: new THREE.Vector3().crossVectors(normal, across), height: 0, rising: false };
    canvas.setPointerCapture(e.pointerId);
    app.status(t('Drag the base; Shift makes it square', '밑면을 끌어 그립니다. Shift는 정사각형'));
  };
  const boxSides = () => { const d = box.to.clone().sub(box.from); return [d.dot(box.across), d.dot(box.along)]; };
  const boxCorners = () => {
    const [a, b] = boxSides();
    const c = (i, j, k) => box.from.clone().addScaledVector(box.across, a * i).addScaledVector(box.along, b * j).addScaledVector(box.normal, box.height * k).toArray();
    return [c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0), c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)];
  };
  const drawBox = () => {
    if (!box) return;
    const c = boxCorners().map(at);
    show(hintEl, [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].map(([i, j]) => line(c[i], c[j], 'stroke="#ffd23f" stroke-width="1.5"')).join(''));
  };
  const boxMove = (e, p) => {
    if (!box.rising) {
      const hit = planeHit(p, box.from, box.normal);
      if (hit) box.to.copy(hit);
      if (e.shiftKey) { const [a, b] = boxSides(); const s = Math.max(Math.abs(a), Math.abs(b)); box.to.copy(box.from).addScaledVector(box.across, s * (Math.sign(a) || 1)).addScaledVector(box.along, s * (Math.sign(b) || 1)); }
    } else {
      // Along the normal as it shows on screen; seen from right above, up and down on the screen counts.
      const [a, b] = [project(box.to.toArray()), project(box.to.clone().add(box.normal).toArray())];
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const size = dx * dx + dy * dy;
      box.height = size > 25 ? ((p.x - box.start.x) * dx + (p.y - box.start.y) * dy) / size : (box.start.y - p.y) * view.pixel(box.to);
      app.status(`${t('Height', '높이')}: ${box.height.toFixed(3)}   ${t('click places the cube, Esc cancels', '클릭하면 놓기, Esc 취소')}`);
    }
    drawBox();
  };
  const boxUp = (p) => {
    const [a, b] = boxSides();
    if (Math.abs(a) < 1e-4 || Math.abs(b) < 1e-4) { cancelBox(); return; }
    box.rising = true;
    box.start = { ...p };
  };
  const cancelBox = () => { box = null; show(hintEl, null); app.status(''); };
  const placeBox = () => {
    const [a, b] = boxSides();
    const height = Math.abs(box.height) < 1e-4 ? 1e-4 : box.height;
    const center = box.from.clone().addScaledVector(box.across, a / 2).addScaledVector(box.along, b / 2).addScaledVector(box.normal, height / 2);
    const axes = [box.across.clone().multiplyScalar(Math.abs(a) / 2), box.along.clone().multiplyScalar(Math.abs(b) / 2), box.normal.clone().multiplyScalar(Math.abs(height) / 2)];
    const matrix = [...['x', 'y', 'z'].map((k) => [...axes.map((v) => v[k]), center[k]]), [0, 0, 0, 1]];
    cancelBox();
    app.op('mesh.primitive_cube_add_gizmo', { matrix });
    view.redraw();
  };

  // ─────────────── together
  function stop() { if (knife) endKnife(false); if (live) endLive(false); if (loop) endLoop(false); if (box) cancelBox(); }
  const leave = () => { stop(); if (['polybuild', 'addcube'].includes(view.tool.name)) { view.tool.name = 'select'; show(hintEl, null); app.status(''); app.invalidate(); } };
  /** The tool the pointer works with from now on: 'polybuild' or 'addcube'; the same again leaves it. */
  const use = (name) => {
    const was = view.tool.name;
    leave();
    if (was === name) return;
    view.tool.name = name;
    app.status(name === 'polybuild' ? BUILD_HELP() : t('Cube: drag its base, then move for the height and click. Esc ends', '큐브: 밑면을 끌어 그린 뒤, 움직여 높이를 정하고 클릭합니다. Esc 끝내기'));
    app.invalidate();
  };
  return {
    knife: { start: startKnife, end: endKnife, state: () => knife }, slideValue, slideFactor, loopCutSlide, use, stop,
    busy: () => Boolean(knife || live || loop || box),
    live: () => live, loop: () => loop, box: () => box,
    pointerDown(e, p) {
      if (knife) { if (e.button === 0) { knife.spot = knifeSpot(p, e); knife.lines.at(-1).push(knife.spot.point); drawKnife(); return true; } if (e.button === 2) { endKnife(false); view.eatMenu(); return true; } return false; }
      if (live) { if (e.button === 2) view.eatMenu(); endLive(e.button === 0); return true; }
      if (loop) { if (e.button === 1) return false; if (e.button === 2) view.eatMenu(); else hoverLoop(p); endLoop(e.button === 0); return true; }
      if (box?.rising) { if (e.button === 2) { view.eatMenu(); cancelBox(); } else if (e.button === 0) placeBox(); else return false; return true; }
      if (e.button !== 0 || e.altKey) return false;
      if (building()) { buildDown(e, p); return true; }
      if (boxing()) { boxDown(e, p); return true; }
      return false;
    },
    pointerMove(e, p) {
      if (knife) { if (e.buttons & 6) return false; knife.spot = knifeSpot(p, e); drawKnife(); return true; }
      if (live) { trackLive(); return true; }
      if (loop) { if (e.buttons & 4) return false; hoverLoop(p); return true; }
      if (box) { boxMove(e, p); return true; }
      if (building() && !e.buttons) drawBuild();
      return false;
    },
    pointerUp(e, p) { if (box && !box.rising) { boxUp(p); return true; } return false; },
    wheel(e, turns = () => (e.deltaY < 0 ? -1 : 1)) { if (!loop) return false; const n = -turns(); if (n) countLoop(n); return true; },
    /** Keys while one of these is under way; they come before every other key of the view. */
    grabKey(e) {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (knife) return knifeKey(e, key);
      if (live) {
        if (key === 'Enter' || key === ' ') endLive(true); else if (key === 'Escape') endLive(false);
        else if (key === 'Backspace') { live.typed = live.typed.slice(0, -1); trackLive(); } else if (/^[0-9.\-]$/.test(key)) { live.typed += key; trackLive(); }
        return true;
      }
      if (loop) { if (key === 'Enter' || key === ' ') endLoop(true); else if (key === 'Escape') endLoop(false); else if (key === 'PageUp' || key === '+') countLoop(1); else if (key === 'PageDown' || key === '-') countLoop(-1); return true; }
      if (box) { if (key === 'Escape') cancelBox(); else if (key === 'Enter' && box.rising) placeBox(); return true; }
      if (key === 'Escape' && ['polybuild', 'addcube'].includes(view.tool.name)) { leave(); return true; }
      return false;
    },
    onKey(e, key, held) {
      if (key === 'k' && (held === '' || held === 'S')) { startKnife({ onlySelected: held === 'S' }); return true; }
      if (key === 'd' && held === '' && building()) { const spot = buildSpot(view.mouse()); if (app.op('mesh.polybuild_split_at_cursor_move', spot)) view.startModal('G', { wasNew: false }); return true; }
      return false;
    },
    /** After the view has been drawn: what lies over it goes along. */
    frame() { if (knife) drawKnife(); else if (loop) drawLoop(); else if (box) drawBox(); else if (!building()) show(hintEl, null); },
    toolButtons(bar, make) {
      if (view.tool.name === 'polybuild') bar.append(make('polybuild', 'tool-polybuild', t('Poly Build', '폴리 빌드'), () => leave(), true));
      if (view.tool.name === 'addcube') bar.append(make('addcube', 'prim-cube', nameOf(getOp('mesh.primitive_cube_add_gizmo')), () => leave(), true));
    },
    dispose() { knifeEl.remove(); hintEl.remove(); },
  };
}
