// Annotations: drawing and rubbing out with the pointer, showing them, and their panel, in a 3D view (createNotesUi) and over the flat editors
// (attachNotes). What they are is core/annotations.js.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { ARROWS, NOTE_LAYER, NOTE_PLACES, annotate, noteLayer, noteLook, notesOf, shownNotes, useNotes } from '../core/annotations.js';
import { h, svg } from './dom.js';
import { icon } from './icons.js';
import { addEnumNames, t } from './i18n.js';
import { button, colorField, noteLine, numField, panel, row, select, textField, toggle } from './widgets.js';

addEnumNames({ ARROW_OPEN: ['Open Arrow', '열린 화살표'], ARROW_OPEN_INVERTED: ['Segment', '거꾸로 열린 화살표'], DIAMOND: ['Square', '마름모'] });
/** How the annotation tool was last set; shared by every view. */
export const noteTool = { mode: 'DRAW', arrowstyle_start: 'NONE', arrowstyle_end: 'NONE', use_stabilizer: false, stabilizer_factor: 0.75, stabilizer_radius: 35 };
const MODES = () => [['DRAW', t('Draw', '그리기')], ['DRAW_STRAIGHT', t('Line', '직선')], ['DRAW_POLY', t('Polyline', '폴리라인')], ['ERASER', t('Eraser', '지우개')]];

/** `view.flatPlace`: for a flat editor, { where(), project([u, v]) → pixels from the top left, back([x, y]) → [u, v] }. */
export function createNotesUi(app, view) {
  const { root, canvas, scene, tool, flatPlace: plane = null } = view;
  const group = new THREE.Group();
  group.userData.overlay = true;
  scene?.add(group);
  const where = () => plane?.where() ?? '';
  /** Commands on notes are about this editor from now on. */
  const claim = () => {
    const [width, height] = size();
    app.ctx.notePlane = plane ? { owner: root, where: where(), width, height, project: plane.project, back: (x, y) => plane.back([x, y]) } : null;
    app.ctx.startNotes = start;
  };
  root.addEventListener('pointerenter', () => { if (!held) claim(); });
  root.addEventListener('pointerdown', () => claim(), true);
  const flatEl = svg('<svg class="notes-flat" data-testid="notes-flat" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></svg>');
  // Over the nodes, the curves and the strips of a flat editor.
  if (plane) flatEl.style.zIndex = 2;
  root.append(flatEl);
  const ring = h('div', { className: 'brush-cursor', style: { display: 'none' } });
  root.append(ring);
  let shown = '';
  let held = null;
  /** With D held the pointer draws, whatever the tool is and however it was last set (Eraser as well). */
  let quick = false;
  const size = () => { const r = root.getBoundingClientRect(); return [r.width, r.height]; };
  const on = () => quick || tool.name === 'annotate';
  const clear = () => { for (const m of [...group.children]) { group.remove(m); m.geometry.dispose(); m.material.dispose(); } };
  const css = (c) => `rgb(${c.map((x) => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055))).join()})`;
  const sync = () => {
    const { doc } = app;
    const [w, hi] = size();
    const visible = view.state.annotations !== false && (plane?.visible?.() ?? true);
    const set = visible ? notesOf(doc, where()) : null;
    const key = `${plane && set ? [[0, 0], [1, 0], [0, 1]].map((p) => plane.project(p).map((x) => x.toFixed(2))).join() : ''}|${set?.id}|${doc._rev ?? 0}|${doc.frame}|${w}x${hi}|${held ? ++held.n : 0}`;
    if (key === shown) return;
    shown = key;
    clear();
    flatEl.replaceChildren();
    for (const layer of set?.layers ?? []) {
      const look = noteLook(layer);
      for (const part of shownNotes(layer, doc.frame)) {
        const at = [];
        const wide = [];
        for (const s of part.strokes) {
          if (s.flat || plane || s.plane) {
            if (!s.flat && !(plane && s.plane)) continue;
            const pixels = s.flat ? s.points.map(([x, y]) => [x * w, (1 - y) * hi]) : s.points.map((q) => plane.project(q));
            if (pixels.length === 1) pixels.push([pixels[0][0] + 0.1, pixels[0][1]]);
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
            for (const [k, v] of Object.entries({ points: pixels.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '), fill: 'none', stroke: css(part.color), 'stroke-width': look.thickness, 'stroke-opacity': part.opacity, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) line.setAttribute(k, v);
            flatEl.append(line);
            continue;
          }
          for (let i = 0; i < Math.max(1, s.points.length - 1); i++) { at.push(...s.points[i], ...(s.points[i + 1] ?? s.points[i])); wide.push(((s.pressure?.[i] ?? 1) + (s.pressure?.[i + 1] ?? 1)) / 2); }
        }
        if (!at.length) continue;
        // Lines drawn with a pen are as thick as it was pressed, in four steps.
        const steps = new Map();
        wide.forEach((p, i) => { const k = Math.max(1, Math.round(p * 4)); if (!steps.has(k)) steps.set(k, []); steps.get(k).push(...at.slice(i * 6, i * 6 + 6)); });
        for (const [k, places] of steps) {
          const material = new LineMaterial({ color: new THREE.Color(...part.color), linewidth: (look.thickness * k) / 4, transparent: part.opacity < 1, opacity: part.opacity, depthTest: !look.inFront, depthWrite: !look.inFront, toneMapped: false });
          material.resolution.set(w, hi);
          const mesh = new LineSegments2(new LineSegmentsGeometry().setPositions(places), material);
          mesh.frustumCulled = false;
          mesh.renderOrder = look.inFront ? 20 : 0;
          mesh.raycast = () => {};
          group.add(mesh);
        }
      }
    }
  };
  const tried = (fine) => { if (!fine) app.status(t('The annotation layer is hidden or locked', '주석 레이어가 숨겨져 있거나 잠겨 있습니다'), true); return fine; };
  /** Draws what there is of the line so far, from the notes as they were when it began. */
  const build = () => {
    app.doc.notes = structuredClone(held.before);
    if (!app.doc.notes) delete app.doc.notes;
    claim();
    held.did = annotate(app.ctx, held.places, held.way);
    shown = '';
    sync();
    view.redraw();
  };
  const place = (e, p) => ({ mouse: [p.x, size()[1] - p.y], pressure: e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 1 });
  const stop = (keep) => {
    const { before, did, way } = held;
    held = null;
    if (!keep || !did) { app.doc.notes = before; if (!before) delete app.doc.notes; shown = ''; sync(); view.redraw(); } else app.commit(way.mode === 'ERASER' ? t('Erase Annotation', '주석 지우기') : t('Annotation Draw', '주석 그리기'));
    app.status('');
  };
  const down = (e, p) => {
    if (held?.way.mode === 'DRAW_POLY') {
      if (e.button === 2) { stop(true); view.eatMenu(); return true; }
      if (e.button === 0) { held.places.push(place(e, p)); build(); return true; }
      return false;
    }
    if (!on() || e.altKey || (e.button !== 0 && !(quick && e.button === 2))) return false;
    const mode = e.button === 2 || e.ctrlKey || e.button === 5 ? 'ERASER' : quick ? (e.shiftKey ? 'DRAW_STRAIGHT' : 'DRAW') : noteTool.mode;
    const { doc } = app;
    held = { way: { ...noteTool, mode }, places: [place(e, p)], before: doc.notes && structuredClone(doc.notes), n: 0, did: false };
    if (e.button === 2) view.eatMenu();
    canvas.setPointerCapture(e.pointerId);
    if (mode === 'DRAW_POLY') { held.places.push(place(e, p)); app.status(t('Click for each corner. Enter or the right button ends the line, Esc cancels', '모서리마다 누르세요. Enter나 오른쪽 버튼으로 끝내고, Esc로 취소합니다')); } else if (mode !== 'ERASER') { build(); tried(held.did); } else build();
    return true;
  };
  const move = (e, p) => {
    const rubbing = held ? held.way.mode === 'ERASER' : !quick && on() && noteTool.mode === 'ERASER';
    if (rubbing) { const r = app.doc.notes?.eraser ?? 25; Object.assign(ring.style, { display: 'block', left: `${p.x}px`, top: `${p.y}px`, width: `${r * 2}px`, height: `${r * 2}px` }); } else ring.style.display = 'none';
    if (!held) return false;
    if (held.way.mode === 'DRAW_POLY') held.places[held.places.length - 1] = place(e, p); else held.places.push(place(e, p));
    build();
    return true;
  };
  const up = () => { if (!held) return false; if (held.way.mode !== 'DRAW_POLY') stop(true); return true; };
  const onKey = (key) => {
    if (!held) return false;
    if (key === 'Escape') { stop(false); return true; }
    if (key === 'Enter' && held.way.mode === 'DRAW_POLY') { held.places.pop(); build(); stop(true); return true; }
    return true;
  };
  // D held down draws; a press of it alone does nothing.
  const win = root.ownerDocument.defaultView ?? window;
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') || e.target?.isContentEditable;
  const keyDown = (e) => {
    // A flat editor gives its keys to nobody while a line is being drawn.
    if (plane && (held ? onKey(e.key) : tool.name === 'annotate' && e.key === 'Escape' && view.isActive() && !typing(e))) { if (!held && e.key === 'Escape' && tool.name) stopTool(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.code === 'KeyD' && !e.repeat && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !typing(e) && view.isActive() && !view.busy()) { quick = true; canvas.style.cursor = 'crosshair'; if (plane) e.stopImmediatePropagation(); }
  };
  const keyUp = (e) => { if (e.code === 'KeyD' && quick) { quick = false; canvas.style.cursor = plane && tool.name ? 'crosshair' : ''; ring.style.display = 'none'; if (held && held.way.mode !== 'DRAW_POLY') stop(true); } };
  win.addEventListener('keydown', keyDown, true);
  win.addEventListener('keyup', keyUp, true);
  const start = (props = {}) => { Object.assign(noteTool, Object.fromEntries(Object.keys(noteTool).filter((k) => k in props).map((k) => [k, props[k]]))); tool.name = 'annotate'; if (plane) canvas.style.cursor = 'crosshair'; app.invalidate(); };
  const stopTool = () => { tool.name = null; canvas.style.cursor = ''; ring.style.display = 'none'; app.invalidate(); };
  if (!plane) claim();

  // ─────────────── the panel
  const act = (id, glyph, title, props) => h('button', { type: 'button', className: 'icon-btn', title, 'aria-label': title, disabled: !app.canRun(id), dataset: { testid: `note-${id.split('.')[1]}${props?.type ? `-${props.type}` : ''}` }, onClick: (e) => { e.stopPropagation(); claim(); app.op(id, props); } }, icon(glyph, 12));
  const sidebar = () => {
    const { doc } = app;
    const set = notesOf(doc, where());
    const layer = noteLayer(doc, where());
    const using = tool.name === 'annotate';
    if (!using && !set && !plane) return [];
    // An editor with two places to write on says which is meant.
    const ending = plane?.name ? `-${where()}` : '';
    const named = (text) => (plane?.name ? `${text}: ${plane.name()}` : text);
    const own = (key, v, label, final = true) => { (doc.notes ??= { sets: [], active: null })[key] = v; app.changed(label, final); };
    const put = (key, v, label, final = true) => { layer[key] = v; app.changed(label, final); };
    const flag = (key, en, ko) => toggle({ value: noteLook(layer)[key], label: t(en, ko), testid: `note-${key}`, onChange: (v) => put(key, v, t(en, ko)) });
    const number = (key, en, ko, more) => { const p = NOTE_LAYER[key]; return row(t(en, ko), numField({ value: noteLook(layer)[key], min: p.min, max: p.max, step: p.step, int: p.int, testid: `note-${key}`, ...more, onChange: (v, final) => put(key, v, t(en, ko), final) })); };
    const color = (key, en, ko) => row(t(en, ko), colorField({ value: noteLook(layer)[key], testid: `note-${key}`, onChange: (v, final) => put(key, v, t(en, ko), final) }));
    const way = (key, label, options) => row(label, select({ value: noteTool[key], options, testid: `note-${key}`, onChange: (v) => { noteTool[key] = v; app.invalidate(); } }));
    const tools = using ? panel(`view-annotate${ending}`, named(t('Annotate', '주석 그리기')), [
      way('mode', t('Mode', '방식'), MODES()),
      ...(noteTool.mode === 'DRAW_STRAIGHT' ? [way('arrowstyle_start', t('Start', '시작 끝'), ARROWS), way('arrowstyle_end', t('End', '끝'), ARROWS)] : []),
      ...(noteTool.mode === 'DRAW' ? [toggle({ value: noteTool.use_stabilizer, label: t('Stabilize Stroke', '손떨림 줄이기'), testid: 'note-stabilize', onChange: (v) => { noteTool.use_stabilizer = v; app.invalidate(); } }),
        ...(noteTool.use_stabilizer ? [row(t('Radius', '반지름'), numField({ value: noteTool.stabilizer_radius, int: true, min: 1, max: 100, step: 1, suffix: ' px', onChange: (v) => { noteTool.stabilizer_radius = v; } })), row(t('Factor', '정도'), numField({ value: noteTool.stabilizer_factor, min: 0, max: 1, step: 0.05, onChange: (v) => { noteTool.stabilizer_factor = v; } }))] : [])] : []),
      ...(noteTool.mode === 'ERASER' ? [row(t('Radius', '반지름'), numField({ value: doc.notes?.eraser ?? 25, int: true, min: 1, max: 500, step: 1, suffix: ' px', testid: 'note-eraser', onChange: (v, final) => own('eraser', v, t('Eraser', '지우개'), final) }))]
        : plane ? [row(t('Placement', '놓는 곳'), select({ value: doc.notes?.placement2d ?? 'PLANE', options: [['PLANE', plane.title?.() ?? t('Canvas', '바탕에 고정')], ['VIEW', t('View', '화면에 고정')]], testid: 'note-placement', onChange: (v) => own('placement2d', v, t('Placement', '놓는 곳')) }))] : [row(t('Placement', '놓는 곳'), select({ value: doc.notes?.placement ?? 'CURSOR', options: NOTE_PLACES.map((p) => [p, { CURSOR: t('3D Cursor', '3D 커서'), SURFACE: t('Surface', '표면'), STROKE: t('Stroke', '가까운 선'), VIEW: t('View', '화면에 고정') }[p]]), testid: 'note-placement', onChange: (v) => own('placement', v, t('Placement', '놓는 곳')) })),
          ...((doc.notes?.placement ?? 'CURSOR') === 'SURFACE' ? [row(t('Offset', '띄우기'), numField({ value: doc.notes?.offset ?? 0.15, min: 0, step: 0.01, onChange: (v, final) => own('offset', v, t('Offset', '띄우기'), final) }))] : [])]),
    ], { icon: 'gp-annotate' }) : null;
    const list = panel(`view-annotations${ending}`, named(t('Annotations', '주석')), [
      ...(plane?.rows?.() ?? []),
      row(t('Data', '데이터'), h('div', { className: 'btn-row', style: { display: 'flex', gap: '3px', alignItems: 'center' } }, h('div', { style: { flex: '1 1 0', minWidth: '0', display: 'flex' } }, select({ value: set?.id ?? '', options: [['', t('(none)', '(없음)')], ...(doc.notes?.sets ?? []).map((s) => [s.id, s.name])], testid: 'note-set', onChange: (v) => { useNotes(doc, where(), v || null); app.changed(t('Annotations', '주석')); } })), act('gpencil.annotation_add', 'add', t('New Annotations', '새 주석')), act('gpencil.data_unlink', 'close', t('Unlink', '떼어 내기')))),
      ...(set ? [
        h('div', { className: 'slot-list', dataset: { testid: 'note-layers' } }, [...set.layers.entries()].reverse().map(([i, l]) => h('div', { className: `slot${set.activeLayer === i ? ' on' : ''}`, onClick: () => { set.activeLayer = i; app.changed(t('Active Layer', '활성 레이어')); } },
          h('span', { style: { width: '9px', height: '9px', borderRadius: '2px', flex: 'none', background: css(noteLook(l).color) } }), h('span', { className: 'name' }, l.name),
          ...[['hide', 'eye', 'eye-off', t('Hide', '숨기기')], ['lock', 'unlock', 'lock', t('Lock', '잠금')]].map(([k, off, onIcon, title]) => h('button', { type: 'button', className: 'icon-btn', title, onClick: (e) => { e.stopPropagation(); l[k] = !l[k]; app.changed(title); } }, icon(l[k] ? onIcon : off, 12)))))),
        h('div', { className: 'btn-row' }, act('gpencil.layer_annotation_add', 'add', t('Add Layer', '레이어 추가')), act('gpencil.layer_annotation_remove', 'remove', t('Remove Layer', '레이어 삭제')), act('gpencil.layer_annotation_move', 'up', t('Move Up', '위로'), { type: 'UP' }), act('gpencil.layer_annotation_move', 'down', t('Move Down', '아래로'), { type: 'DOWN' }), act('gpencil.annotation_active_frame_delete', 'delete', t('Delete the Drawing of This Frame', '이 프레임의 그림 지우기'))),
        ...(layer ? [
          row(t('Name', '이름'), textField({ value: layer.name, testid: 'note-name', onChange: (v) => { if (v.trim()) put('name', v.trim(), t('Name', '이름')); } })), color('color', 'Color', '색'), number('thickness', 'Thickness', '두께', { suffix: ' px' }), number('opacity', 'Opacity', '불투명도'), flag('inFront', 'In Front', '앞에 보이기'),
          toggle({ value: Boolean(layer.lockFrame), label: t('Keep This Drawing', '이 그림 유지'), testid: 'note-lockFrame', onChange: (v) => { layer.heldAt = doc.frame; put('lockFrame', v, t('Keep This Drawing', '이 그림 유지')); } }),
          flag('onion', 'Onion Skin', '어니언 스킨'), ...(noteLook(layer).onion ? [number('before', 'Before', '앞 그림'), color('beforeColor', 'Before Color', '앞 그림 색'), number('after', 'After', '뒤 그림'), color('afterColor', 'After Color', '뒤 그림 색')] : []),
        ] : []),
      ] : [noteLine(t('Drawing makes new ones.', '그리면 새로 만들어집니다.'))]),
      ...(using ? plane ? [button(t('Done', '끝내기'), stopTool, { icon: 'check', className: 'block', testid: 'note-stop' })] : [] : [button(t('Annotate', '주석 그리기'), () => start(), { icon: 'gp-annotate', className: 'block', testid: 'note-start', title: t('Or hold D and draw', '또는 D를 누른 채 그리기') })]),
    ], { icon: 'gp-annotate', closed: !using });
    return [tools, list].filter(Boolean);
  };
  return {
    down, move, up, onKey, sync, sidebar, start, cancel: () => { if (held) stop(false); }, holding: () => Boolean(held), tool: () => tool.name === 'annotate',
    key: () => JSON.stringify([where(), tool.name, noteTool, app.doc.notes && { ...app.doc.notes, sets: app.doc.notes.sets.map((s) => ({ ...s, layers: s.layers.map(({ strokes, ...l }) => [l, strokes.length]) })) }]),
    dispose: () => { clear(); scene?.remove(group); flatEl.remove(); ring.remove(); win.removeEventListener('keydown', keyDown, true); win.removeEventListener('keyup', keyUp, true); if (app.ctx.startNotes === start) { delete app.ctx.startNotes; app.ctx.notePlane = null; } },
  };
}

/**
 * Notes over a flat editor. `root`: what it draws on, `where()`: the name its notes are kept under, `project` and `back` between its own places and
 * pixels of `root`, `title()`: what notes stick to, `name()`: what the place is called where an editor has two, `visible()`: whether it is seen now,
 * `rows()`: what its panel begins with. The editor calls sync() when it is drawn, and shows panels(); key() changes when those do.
 */
export function attachNotes(app, { root, where, project, back, title, name, visible, rows }) {
  let over = false;
  const tool = { name: null };
  const eatMenu = () => { const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); }; root.addEventListener('contextmenu', eat, { capture: true, once: true }); setTimeout(() => root.removeEventListener('contextmenu', eat, true), 400); };
  const ui = createNotesUi(app, { root, canvas: root, tool, state: {}, redraw: () => {}, eatMenu, isActive: () => over, busy: () => false, flatPlace: { where, project, back, title, name, visible, rows } });
  const local = (e) => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onControl = (e) => Boolean(e.target.closest?.('button, input, select, textarea, .node-backdrop-read'));
  const give = (handler, guard = () => true) => (e) => { if (guard(e) && handler(e, local(e))) { e.preventDefault(); e.stopImmediatePropagation(); } };
  root.addEventListener('pointerdown', give(ui.down, (e) => ui.holding() || ((visible?.() ?? true) && !onControl(e))), true);
  root.addEventListener('pointermove', give(ui.move), true);
  root.addEventListener('pointerup', give(ui.up), true);
  root.addEventListener('pointercancel', () => ui.cancel(), true);
  root.addEventListener('pointerenter', () => { over = true; });
  root.addEventListener('pointerleave', () => { over = false; });
  return { sync: ui.sync, panels: ui.sidebar, key: ui.key, start: ui.start, cancel: ui.cancel, dispose: ui.dispose };
}
