// The common commands beyond the basic File, Edit and View menus: rectangle selection and zoom, picking what
// lies hidden under the pointer, selection history, bounding boxes, visibility and look of many objects at once,
// skip-recompute and freeze, saved cameras and a home view, stereo display, full screen, tree navigation, plain
// groups and text documents, links (light copies that follow an object, also in another open document), the
// units calculator, the double-click edit mode, a problem report and safe mode. They are added to STD_MENUS.
import { defineCommand } from './registry.js';
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { placeShape } from '../core/placement.js';
import { brepText, compound } from '../core/geom.js';
import { LENGTH_UNITS, ANGLE_UNITS, OTHER_UNITS, unitOf } from '../core/units.js';
import { STD_MENUS } from './std.js';

const hasDoc = (app) => app.hasDoc();
const hasSel = (app) => app.hasDoc() && app.selectedObjects().length > 0;
const hasView = (app) => app.hasDoc() && Boolean(app.viewport);
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const C = (id, icon, ko, en, run, extra = {}) => defineCommand(id, { icon, ko, en, run, ...extra });

// ───────────────────────── selection

/** Rectangle selection in the 3D view: whole objects or their faces, edges and vertices. */
function boxSelect(app, mode) {
  const vp = app.viewport;
  if (!vp) return undefined;
  app.notify('info', mode === 'objects' ? tr(app, '3D 보기에서 상자를 끌어 객체를 고르세요 (Esc: 취소).', 'Drag a box in the 3D view to select objects (Esc cancels).') : tr(app, '3D 보기에서 상자를 끌어 면·모서리·꼭짓점을 고르세요 (Esc: 취소).', 'Drag a box in the 3D view to select faces, edges and vertices (Esc cancels).'));
  return new Promise((resolve) => {
    vp.startBox(mode === 'objects' ? 'select' : 'element', (rect) => {
      if (!rect) { resolve(null); return; }
      const hits = vp.boxPick(rect, mode);
      const items = hits.map((h) => app.pickToSelection(h) ?? null).filter(Boolean).map(({ obj, sub }) => ({ obj, sub }));
      app.select(items);
      app.notify('info', tr(app, `${items.length}개를 골랐습니다.`, `Selected ${items.length}.`));
      resolve(items);
    });
  });
}

function boxZoom(app) {
  const vp = app.viewport;
  if (!vp) return undefined;
  app.notify('info', tr(app, '확대할 곳을 상자로 끌어 주세요 (Esc: 취소).', 'Drag a box round the area to zoom to (Esc cancels).'));
  return new Promise((resolve) => vp.startBox('zoom', (rect) => { if (rect) vp.zoomToRect(rect); resolve(Boolean(rect)); }));
}

/** Everything under the pointer (hidden ones too), as a menu to pick one from. */
async function clarifySelection(app, at = null) {
  const vp = app.viewport;
  if (!vp) return undefined;
  const r = vp.canvas.getBoundingClientRect();
  const x = at?.x ?? r.left + (vp.mouse.inside || vp.mouse.x ? vp.mouse.x : r.width / 2);
  const y = at?.y ?? r.top + (vp.mouse.inside || vp.mouse.y ? vp.mouse.y : r.height / 2);
  const hits = vp.pickAll(x, y);
  const doc = app.doc();
  if (!hits.length) { app.notify('info', tr(app, '포인터 밑에 아무것도 없습니다.', 'Nothing under the pointer.')); return null; }
  const handlers = {};
  const items = hits.slice(0, 40).map((h, i) => {
    const item = app.pickToSelection(h);
    const id = `custom:clarify:${i}`;
    handlers[id] = () => { app.select([{ obj: item.obj, sub: item.sub }]); return item; };
    return { id, label: `${doc.get(item.obj)?.label ?? item.obj} · ${item.sub || tr(app, '객체', 'object')}`, icon: h.kind === 'face' ? 'pickFace' : h.kind === 'edge' ? 'pickEdge' : 'pickVertex' };
  });
  const s = app.toScreen(x - r.left + r.left, y);
  return app.showMenu(items, { x: s.x + 1, y: s.y + 1, flipY: s.y }, 'clarify', { handlers, header: { icon: 'clarifySelect', title: tr(app, '고를 것', 'Pick one') } });
}

/** Every object built from the same source as the selected ones: the source, its links and its clones. */
export function instancesOf(doc, names) {
  const sources = new Set();
  const sourceOf = (o) => (o?.type === 'app.link' && !o.props.LinkedDocument ? o.props.LinkedObject : o?.type === 'draft.clone' && o.props.Objects?.length === 1 ? o.props.Objects[0] : null);
  for (const n of names) { let o = doc.get(n); let guard = 0; while (sourceOf(o) && guard++ < 20) o = doc.get(sourceOf(o)); if (o) sources.add(o.name); }
  const out = new Set(sources);
  let grew = true;
  while (grew) { grew = false; for (const o of doc.list()) { const s = sourceOf(o); if (s && out.has(s) && !out.has(o.name)) { out.add(o.name); grew = true; } } }
  return doc.list().map((o) => o.name).filter((n) => out.has(n));
}

/** References to the selection put into the consoles as `sel`, `obj` and `sub`. */
async function sendToConsole(app) {
  const doc = app.doc();
  const sel = app.selection();
  const first = sel[0];
  globalThis.sel = sel.map((s) => ({ obj: doc.get(s.obj), sub: s.sub }));
  globalThis.obj = first ? doc.get(first.obj) : null;
  globalThis.sub = first?.sub ?? '';
  const names = sel.map((s) => s.obj);
  app.report(`>>> sel = [${sel.map((s) => `${s.obj}${s.sub ? `.${s.sub}` : ''}`).join(', ')}]; obj = ${first?.obj ?? 'None'}; sub = '${first?.sub ?? ''}'`, 'input');
  if (app.settings().consoleLanguage === 'python' && app.python?.runSource) {
    const lines = [`sel = [${names.map((n) => `App.ActiveDocument.getObject(${JSON.stringify(n)})`).join(', ')}]`, `obj = sel[0] if sel else None`, `sub = ${JSON.stringify(first?.sub ?? '')}`];
    try { await app.python.runSource('<selection>', lines.join('\n')); } catch { /* the JavaScript names are there */ }
  }
  app.focusConsole();
}

C('sel.box', 'boxSelect', '상자 선택', 'Box selection', (app) => boxSelect(app, 'objects'), { enabled: hasView, key: 'Shift+B', tipKo: '3D 보기에서 상자를 끌어 그 안의 객체를 고릅니다.', tipEn: 'Selects the objects inside a box dragged in the 3D view.' });
C('sel.boxElement', 'boxSelectElement', '요소 상자 선택', 'Box element selection', (app) => boxSelect(app, 'elements'), { enabled: hasView, key: 'Shift+E', tipKo: '상자 안에 다 들어가는 면·모서리·꼭짓점을 고릅니다.', tipEn: 'Selects the faces, edges and vertices wholly inside a dragged box.' });
C('view.boxZoom', 'boxZoom', '상자 확대', 'Box zoom', (app) => boxZoom(app), { enabled: hasView, key: 'Ctrl+B', tipKo: '끌어 그린 상자 영역이 보기를 채우도록 확대합니다.', tipEn: 'Zooms so that a dragged box fills the view.' });
C('sel.clarify', 'clarifySelect', '가려진 것 고르기', 'Clarify selection', (app, ctx) => clarifySelection(app, ctx?.at), { enabled: hasView, key: 'Alt+G', tipKo: '포인터 밑에 겹친 면·모서리·꼭짓점을 모두 보여 주고 하나를 고르게 합니다(뒤에 가려진 것도).', tipEn: 'Lists every face, edge and vertex under the pointer, hidden ones too, to pick one.' });
C('sel.back', 'selBack', '이전 선택', 'Selection back', (app) => app.selectionBack(), { enabled: (app) => app.hasDoc() && app.canSelectionBack(), tipKo: '선택 기록에서 하나 앞의 선택으로 돌아갑니다.', tipEn: 'Goes back to the previous selection in the history.' });
C('sel.forward', 'selForward', '다음 선택', 'Selection forward', (app) => app.selectionForward(), { enabled: (app) => app.hasDoc() && app.canSelectionForward(), tipKo: '되돌아온 선택 기록에서 다시 앞으로 갑니다.', tipEn: 'Goes forward again in the selection history.' });
C('sel.boundingBox', 'selBoundBox', '선택 경계 상자', 'Selection bounding box', (app) => { app.updateSettings({ selBoundingBox: !app.settings().selBoundingBox }); app.refreshSelectionBoxes(); }, { checked: (app) => Boolean(app.settings().selBoundingBox), tipKo: '고른 객체를 둘러싼 경계 상자를 3D 보기에 그립니다.', tipEn: 'Draws the bounding box of each selected object in the 3D view.' });
C('sel.instances', 'selInstances', '같은 원본 모두 선택', 'Select all instances', (app) => app.select(instancesOf(app.doc(), app.selectedObjects())), { enabled: hasSel, tipKo: '고른 객체의 원본과 그 링크·복제를 모두 고릅니다.', tipEn: 'Selects the source of the selected objects and all its links and clones.' });
C('sel.sendToConsole', 'sendToConsole', '선택을 콘솔로', 'Send to console', (app) => sendToConsole(app), { enabled: hasSel, tipKo: '고른 객체를 콘솔 변수 sel·obj·sub 로 넘깁니다.', tipEn: 'Puts the selection into the console as the variables sel, obj and sub.' });

// ───────────────────────── visibility and look

function setAllVisible(app, fn, label) {
  const doc = app.doc();
  doc.transact(label, () => { for (const o of doc.list()) doc.setView(o.name, 'Visibility', fn(o)); });
  app.syncScene(); app.renderTree();
}

/** A colour of its own for each selected object: hues spread round the colour wheel, a random start. */
export function randomColors(count, seed = Math.random()) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const h = ((seed + i * 0.618034) % 1) * 360;
    const s = 0.55; const l = 0.6;
    const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    out.push(`#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  }
  return out;
}

C('view.hideAll', 'eyeNone', '모두 숨기기', 'Hide all', (app) => setAllVisible(app, () => false, 'hide all'), { enabled: hasDoc, tipKo: '문서의 모든 객체를 숨깁니다.', tipEn: 'Hides every object of the document.' });
C('view.toggleAll', 'eyeSwap', '보이기 뒤집기', 'Toggle all objects', (app) => setAllVisible(app, (o) => o.view?.Visibility === false, 'toggle all'), { enabled: hasDoc, tipKo: '보이는 객체는 숨기고 숨은 객체는 보입니다.', tipEn: 'Hides the shown objects and shows the hidden ones.' });
C('view.showSelection', 'eyeShowSel', '선택 보이기', 'Show selection', (app) => app.setVisibility(app.selectedObjects(), true), { enabled: hasSel, tipKo: '고른 객체를 보이게 합니다.', tipEn: 'Shows the selected objects.' });
C('view.toggleSelectable', 'selectableToggle', '선택 가능 전환', 'Toggle selectability', (app) => {
  const doc = app.doc(); const names = app.selectedObjects();
  doc.transact('selectable', () => { for (const n of names) doc.setView(n, 'Selectable', doc.get(n).view?.Selectable === false); });
  app.syncScene(); app.renderPanels();
}, { enabled: hasSel, tipKo: '고른 객체를 3D 보기에서 고를 수 있게/없게 바꿉니다(트리에서는 늘 고를 수 있음).', tipEn: 'Makes the selected objects pickable or not in the 3D view (the tree can always select them).' });
C('view.toggleTransparency', 'transparencyToggle', '투명 전환', 'Toggle transparency', (app) => {
  const doc = app.doc(); const names = app.selectedObjects();
  const anySolid = names.some((n) => !(Number(doc.get(n).view?.Transparency) > 0));
  doc.transact('transparency', () => { for (const n of names) doc.setView(n, 'Transparency', anySolid ? 70 : 0); });
  app.syncScene(); app.renderPanels();
}, { enabled: hasSel, key: 'V T', tipKo: '고른 객체를 반투명(70%)과 불투명 사이에서 바꿉니다.', tipEn: 'Switches the selected objects between see-through (70%) and solid.' });
C('view.randomColor', 'randomColor', '무작위 색', 'Random color', (app) => {
  const doc = app.doc(); const names = app.selectedObjects(); const colors = randomColors(names.length);
  doc.transact('random color', () => names.forEach((n, i) => doc.setView(n, 'ShapeColor', colors[i])));
  app.syncScene(); app.renderPanels();
}, { enabled: hasSel, tipKo: '고른 객체마다 서로 다른 색을 무작위로 줍니다.', tipEn: 'Gives each selected object a random colour of its own.' });

// ───────────────────────── recompute

C('std.skipRecompute', 'skipRecompute', '자동 다시 계산 멈춤', 'Skip recomputes', (app) => {
  const doc = app.doc();
  doc.meta.skipRecompute = !doc.meta.skipRecompute;
  app.notify('info', doc.meta.skipRecompute ? tr(app, '자동 다시 계산을 멈췄습니다. Ctrl+R 로만 다시 계산합니다.', 'Automatic recomputes are off: only Ctrl+R recomputes.') : tr(app, '자동 다시 계산을 다시 켰습니다.', 'Automatic recomputes are on again.'));
  app.renderToolbarState?.();
  if (!doc.meta.skipRecompute) app.recompute();
}, { enabled: hasDoc, checked: (app) => Boolean(app.doc()?.meta.skipRecompute), tipKo: '이 문서는 바뀌어도 저절로 다시 계산하지 않습니다(다시 계산 명령만 동작).', tipEn: 'This document no longer recomputes by itself; only the Recompute command does.' });
C('std.toggleFreeze', 'freeze', '고정 전환', 'Toggle freeze', (app) => {
  const doc = app.doc(); const names = app.selectedObjects();
  const frozen = new Set(doc.meta.frozen ?? []);
  const freeze = names.some((n) => !frozen.has(n));
  for (const n of names) { if (freeze) frozen.add(n); else frozen.delete(n); }
  doc.transact(freeze ? 'freeze' : 'unfreeze', () => { doc.meta.frozen = [...frozen]; });
  if (!freeze) for (const n of names) doc.touch(n);
  app.renderTree();
  if (!freeze) app.recompute();
}, { enabled: hasSel, tipKo: '고른 객체를 지금 모양으로 고정해 다시 계산에서 건너뜁니다(다시 누르면 풀림).', tipEn: 'Freezes the selected objects as they are: recomputes pass them by (again to unfreeze).' });

// ───────────────────────── cameras

const camLabel = (app, s) => `${tr(app, '카메라', 'Camera')}  target ${s.target.map((v) => v.toFixed(2)).join(', ')} · dir ${s.dir.map((v) => v.toFixed(3)).join(', ')} · up ${s.up.map((v) => v.toFixed(3)).join(', ')} · distance ${s.distance.toFixed(2)} · ${s.ortho ? 'orthographic' : 'perspective'}`;

async function saveCamera(app) {
  const doc = app.doc(); const vp = app.viewport;
  const cams = doc.meta.cameras ?? [];
  const name = await app.prompt({ title: tr(app, '카메라 저장', 'Save camera'), label: tr(app, '이름', 'Name'), value: `${tr(app, '보기', 'View')} ${cams.length + 1}` });
  if (!name) return null;
  doc.transact('save camera', () => { doc.meta.cameras = [...cams.filter((c) => c.name !== name), { name, ...vp.cameraState() }]; });
  app.notify('info', tr(app, `카메라 "${name}"을(를) 저장했습니다.`, `Saved camera "${name}".`));
  return name;
}

async function restoreCamera(app, name = null) {
  const doc = app.doc(); const vp = app.viewport;
  const cams = doc.meta.cameras ?? [];
  if (!cams.length) { app.notify('info', tr(app, '저장한 카메라가 없습니다.', 'No saved cameras.')); return null; }
  let pick = name;
  if (!pick) {
    const v = await app.form({ ko: '카메라 불러오기', en: 'Restore camera', icon: 'cameraRestore', fields: [{ key: 'name', kind: 'enum', ko: '카메라', en: 'Camera', options: cams.map((c) => c.name), value: cams[cams.length - 1].name }, { key: 'remove', kind: 'bool', ko: '불러온 뒤 목록에서 지우기', en: 'Delete it from the list afterwards', value: false }] });
    if (!v) return null;
    pick = v.name;
    if (v.remove) doc.transact('delete camera', () => { doc.meta.cameras = cams.filter((c) => c.name !== pick); });
  }
  const cam = cams.find((c) => c.name === pick);
  if (cam) vp.glide({ target: new vp.target.constructor(...cam.target), dir: new vp.dir.constructor(...cam.dir).normalize(), up: new vp.up.constructor(...cam.up).normalize(), distance: cam.distance }, true);
  return cam?.name ?? null;
}

C('view.rotateLeft', 'rotateLeft90', '왼쪽으로 90° 돌리기', 'Rotate left', (app) => app.viewport.rollBy(Math.PI / 2), { enabled: hasView, tipKo: '보기를 시선 축 둘레로 왼쪽(반시계)으로 90° 돌립니다.', tipEn: 'Turns the view 90° anticlockwise about the line of sight.' });
C('view.rotateRight', 'rotateRight90', '오른쪽으로 90° 돌리기', 'Rotate right', (app) => app.viewport.rollBy(-Math.PI / 2), { enabled: hasView, tipKo: '보기를 시선 축 둘레로 오른쪽(시계)으로 90° 돌립니다.', tipEn: 'Turns the view 90° clockwise about the line of sight.' });
C('view.storeView', 'viewStore', '작업 보기 기억', 'Store working view', (app) => { const tab = app.activeTab(); tab.workingView = app.viewport.cameraState(); app.notify('info', tr(app, '지금 보기를 기억했습니다.', 'Stored the working view.')); }, { enabled: hasView, tipKo: '지금 카메라를 기억합니다(작업 보기 되돌리기로 돌아옴).', tipEn: 'Remembers the camera (Recall working view returns to it).' });
C('view.recallView', 'viewRecall', '작업 보기 되돌리기', 'Recall working view', (app) => { const s = app.activeTab()?.workingView; if (s) app.viewport.setCameraState(s); }, { enabled: (app) => hasView(app) && Boolean(app.activeTab()?.workingView), tipKo: '기억해 둔 작업 보기로 돌아갑니다.', tipEn: 'Returns to the stored working view.' });
C('view.saveCamera', 'cameraSave', '카메라 저장…', 'Save camera…', (app) => saveCamera(app), { enabled: hasView, tipKo: '지금 카메라를 이름을 붙여 문서에 저장합니다.', tipEn: 'Saves the camera in the document under a name.' });
C('view.restoreCamera', 'cameraRestore', '카메라 불러오기…', 'Restore camera…', (app) => restoreCamera(app), { enabled: (app) => hasView(app) && Boolean(app.doc()?.meta.cameras?.length), tipKo: '문서에 저장한 카메라 중 하나로 돌아갑니다.', tipEn: 'Returns to one of the cameras saved in the document.' });
C('view.home', 'viewHome', '홈 보기', 'Home view', (app) => { const h = app.settings().homeCamera; if (h) app.viewport.setCameraState(h); else app.setView('iso'); }, { enabled: hasView, key: 'Home', tipKo: '홈으로 정한 보기로 갑니다(정하지 않았으면 등각 보기).', tipEn: 'Goes to the home view (the isometric view until one is set).' });
C('view.setHome', 'viewSetHome', '지금 보기를 홈으로', 'Set home view', (app) => { app.updateSettings({ homeCamera: app.viewport.cameraState() }); app.notify('info', tr(app, '지금 보기를 홈 보기로 정했습니다.', 'This view is the home view now.')); }, { enabled: hasView, tipKo: '지금 카메라를 홈 보기로 정합니다.', tipEn: 'Makes the camera the home view.' });
C('view.copyCamera', 'cameraCopy', '카메라 위치 보고', 'Issue camera position', async (app) => {
  const s = app.viewport.cameraState();
  app.report(camLabel(app, s), 'log');
  try { await navigator.clipboard?.writeText(JSON.stringify(s)); } catch { /* the report has it */ }
  app.showReport();
  return s;
}, { enabled: hasView, tipKo: '카메라 위치·방향을 보고서에 적고 클립보드에 복사합니다.', tipEn: 'Writes the camera position and direction to the report and copies it.' });

// ───────────────────────── stereo, full screen

const stereo = { mode: 'off' };
const setStereo = (app, mode) => { stereo.mode = mode; app.viewport?.setStereo(mode); };
for (const [mode, icon, ko, en, tipKo, tipEn] of [
  ['off', 'stereoOff', '입체 보기 끄기', 'Stereo off', '입체 표시를 끄고 보통 보기로 돌아갑니다.', 'Turns stereo display off.'],
  ['anaglyph', 'stereoAnaglyph', '적청 입체', 'Stereo red/cyan', '빨강·청록 안경으로 보는 입체 보기입니다.', 'Stereo for red/cyan glasses.'],
  ['rows', 'stereoRows', '가로줄 교차 입체', 'Stereo interleaved rows', '두 눈의 그림을 한 줄씩 엇갈려 그립니다(줄 교차 3D 모니터).', 'Draws the two eyes on alternate rows (line-interleaved 3D monitors).'],
  ['columns', 'stereoColumns', '세로줄 교차 입체', 'Stereo interleaved columns', '두 눈의 그림을 한 열씩 엇갈려 그립니다(열 교차 3D 모니터).', 'Draws the two eyes on alternate columns (column-interleaved 3D monitors).'],
]) C(`view.stereo.${mode}`, icon, ko, en, (app) => setStereo(app, mode), { enabled: hasView, checked: () => stereo.mode === mode, tipKo, tipEn });

/** Full screen: the whole window, or the 3D view alone (menus, toolbars and panels hidden; Esc ends it). */
async function fullScreen(app, viewOnly) {
  const rootEl = document.documentElement;
  const on = !rootEl.classList.contains(viewOnly ? 'view-fullscreen' : 'main-fullscreen');
  rootEl.classList.toggle('view-fullscreen', viewOnly && on);
  rootEl.classList.toggle('main-fullscreen', !viewOnly && on);
  const win = app.appWindow();
  try {
    if (win) await win.setFullscreen(on);
    else if (on && !document.fullscreenElement) await rootEl.requestFullscreen?.();
    else if (!on && document.fullscreenElement) await document.exitFullscreen?.();
  } catch { /* the class alone still hides the bars */ }
  if (on && viewOnly) {
    const off = (e) => { if (e.key === 'Escape') { document.removeEventListener('keydown', off, true); if (rootEl.classList.contains('view-fullscreen')) fullScreen(app, true); } };
    document.addEventListener('keydown', off, true);
  }
  // The browser ends its own full screen with Esc without passing the key on: the bars come back with it.
  if (on && !win) {
    const left = () => { if (document.fullscreenElement) return; document.removeEventListener('fullscreenchange', left); rootEl.classList.remove('view-fullscreen', 'main-fullscreen'); setTimeout(() => app.viewport?.resize(), 60); };
    document.addEventListener('fullscreenchange', left);
  }
  setTimeout(() => app.viewport?.resize(), 60);
  return on;
}
C('view.fullscreen', 'viewFullscreen', '3D 보기만 전체 화면', 'Fullscreen 3D view', (app) => fullScreen(app, true), { enabled: hasView, key: 'Shift+F11', checked: () => document.documentElement.classList.contains('view-fullscreen'), tipKo: '메뉴·도구 모음·패널을 감추고 3D 보기로 화면을 채웁니다(Esc: 끝).', tipEn: 'Hides menus, toolbars and panels and fills the screen with the 3D view (Esc ends it).' });
C('window.fullscreen', 'windowFullscreen', '전체 화면', 'Fullscreen', (app) => fullScreen(app, false), { key: 'Alt+F11', checked: () => document.documentElement.classList.contains('main-fullscreen'), tipKo: '프로그램 창을 전체 화면으로 바꾸거나 되돌립니다.', tipEn: 'Switches the program window to full screen and back.' });

// ───────────────────────── tree

function treeKeyOf(doc, name) {
  const chain = [];
  let p = doc.parentOf(name);
  while (p && chain.length < 30) { chain.unshift(p.name); p = doc.parentOf(p.name); }
  return `${chain.map((n) => `/${n}`).join('')}/${name}`;
}
function treeOpen(app, open) {
  const doc = app.doc(); const ex = app.expanded();
  for (const n of app.selectedObjects()) {
    const key = treeKeyOf(doc, n);
    if (open) { app.revealInTree(n); ex.add(key); } else for (const k of [...ex]) if (k === key || k.startsWith(`${key}/`)) ex.delete(k);
  }
  app.renderTree();
}
C('tree.reveal', 'treeReveal', '트리에서 선택 찾기', 'Go to selection', (app) => { for (const n of app.selectedObjects()) app.revealInTree(n); app.renderTree(); app.scrollTreeToSelection(); }, { enabled: hasSel, tipKo: '고른 객체가 보이도록 모델 트리를 펼치고 스크롤합니다.', tipEn: 'Expands and scrolls the model tree to the selected object.' });
C('tree.expandSel', 'treeExpandSel', '선택 펼치기', 'Expand selected item', (app) => treeOpen(app, true), { enabled: hasSel, tipKo: '트리에서 고른 항목을 펼칩니다.', tipEn: 'Expands the selected items in the tree.' });
C('tree.collapseSel', 'treeCollapseSel', '선택 접기', 'Collapse selected item', (app) => treeOpen(app, false), { enabled: hasSel, tipKo: '트리에서 고른 항목(과 그 아래)을 접습니다.', tipEn: 'Collapses the selected items (and those below) in the tree.' });
C('tree.preselect', 'treePreselect', '트리에서 미리 보이기', 'Pre-selection', (app) => app.updateSettings({ treePreselect: app.settings().treePreselect === false }), { checked: (app) => app.settings().treePreselect !== false, tipKo: '트리 줄에 포인터를 올리면 3D 보기에서 그 객체를 밝힙니다.', tipEn: 'Hovering a tree row lights its object in the 3D view.' });
C('tree.allDocs', 'treeAllDocs', '모든 문서 보이기', 'All documents', (app) => app.updateSettings({ treeAllDocs: !app.settings().treeAllDocs }), { checked: (app) => Boolean(app.settings().treeAllDocs), tipKo: '트리에 열린 문서를 모두 보여 줍니다(누르면 그 문서로 바뀜).', tipEn: 'Shows every open document in the tree (a click switches to that document).' });
C('tree.recordSel', 'treeRecordSel', '트리 선택 기록', 'Record selection', (app) => app.updateSettings({ treeRecordSelection: app.settings().treeRecordSelection === false }), { checked: (app) => app.settings().treeRecordSelection !== false, tipKo: '트리에서 고른 것도 선택 기록(이전·다음 선택)에 남깁니다.', tipEn: 'Tree selections go into the selection history too (selection back and forward).' });

// ───────────────────────── groups, text documents

C('std.group', 'newGroup', '새 그룹', 'New group', async (app) => {
  const doc = app.doc(); const names = app.selectedObjects();
  let made = null;
  app.transact('group', () => {
    made = doc.addObject('app.group', { label: 'Group' });
    // The selected objects move into the new group (out of any group they were in).
    for (const o of doc.list()) if (o.type === 'app.group' && o.name !== made.name && o.props.Group?.some((n) => names.includes(n))) doc.setProp(o.name, 'Group', o.props.Group.filter((n) => !names.includes(n)));
    doc.setProp(made.name, 'Group', names);
  });
  app.select([made.name]);
  app.renderTree();
  return made.name;
}, { enabled: hasDoc, tipKo: '빈 그룹(폴더)을 만듭니다. 고른 객체가 있으면 그 안에 넣습니다.', tipEn: 'Makes a group (a folder); the selected objects go into it.' });

defineType('app.textDocument', {
  wb: 'part', icon: 'textDocument', ko: '글 문서', en: 'Text document', base: 'Text', kind: 'data', placement: false,
  tipKo: '메모·설명을 적어 두는 글 객체입니다. 두 번 누르면 편집합니다.', tipEn: 'A note kept in the document; double click to edit it.',
  props: [P('Text', 'string', '', { group: 'Base', ko: '글', en: 'Text' })],
  onOpen: (obj, app) => app.editText(obj.name, 'Text'),
  build: () => ({}),
});
C('std.textDocument', 'textDocument', '글 문서', 'Text document', async (app) => { const name = await app.create('app.textDocument'); if (name) await app.editText(name, 'Text'); return name; }, { enabled: hasDoc, tipKo: '메모를 적는 글 문서를 트리에 넣고 엽니다.', tipEn: 'Adds a text document (notes) to the tree and opens it.' });

// ───────────────────────── links

const LP = (key, kind, value, ko, en, extra = {}) => P(key, kind, value, { group: 'Link', ko, en, ...extra });

/** The result a link points at: in this document, or (LinkedDocument) in another open one. */
function linkTarget(o, ctx) {
  const p = o.props;
  if (!p.LinkedObject) throw codeError('missingInput');
  if (p.LinkedDocument) {
    const r = ctx.external?.(p.LinkedDocument, p.LinkedObject);
    if (!r) throw codeError('missingInput', `${p.LinkedDocument}#${p.LinkedObject}`);
    if (r.error) throw codeError('inputError', p.LinkedObject);
    return r;
  }
  return ctx.result(p.LinkedObject);
}

defineType('app.link', {
  wb: 'part', icon: 'linkObject', ko: '링크', en: 'Link', base: 'Link',
  tipKo: '다른 객체(다른 문서의 것도)를 가볍게 다시 쓰는 객체입니다. 원본이 바뀌면 따라 바뀌고, 위치·색·보이기는 따로 가집니다.', tipEn: 'A light reuse of another object (also in another open document): it follows the source, with a placement, colour and visibility of its own.',
  props: [
    LP('LinkedObject', 'link', null, '원본', 'Linked object'),
    LP('LinkedDocument', 'string', '', '원본 문서', 'Linked document', { tipKo: '비우면 이 문서', tipEn: 'Empty: this document' }),
    LP('LinkedSub', 'string', '', '원본의 부분', 'Linked sub-element', { tipKo: 'Face2, Edge5 … 비우면 전체', tipEn: 'Face2, Edge5 … empty: the whole object' }),
    LP('Scale', 'float', 1, '배율', 'Scale', { min: 1e-6 }),
  ],
  // A link to another document cannot see when that document changes: it is rebuilt on every recompute (a cheap copy).
  cacheKey: (o) => (o.props.LinkedDocument ? `${o.props.LinkedDocument}#${o.props.LinkedObject}#${Math.random()}` : null),
  build: (o, ctx) => {
    const r = linkTarget(o, ctx);
    if (!r.shape) throw codeError('noShape', o.props.LinkedObject);
    let s = r.shape.clone();
    if (o.props.LinkedSub) { const sub = subElement(s, o.props.LinkedSub); if (!sub) throw codeError('badValue', o.props.LinkedSub); s = sub; }
    const k = Number(o.props.Scale) || 1;
    if (Math.abs(k - 1) > 1e-12) s = s.scale(k, [0, 0, 0]);
    return { shape: placeShape(s, o.props.Placement) };
  },
});

defineType('app.linkGroup', {
  wb: 'part', icon: 'linkGroup', ko: '링크 그룹', en: 'Link group', base: 'LinkGroup', kind: 'group', group: true,
  tipKo: '링크 여럿을 한 위치로 묶은 그룹입니다.', tipEn: 'A group of links moved by one placement.',
  props: [P('Group', 'linkList', [], { group: 'Base', ko: '링크', en: 'Links' })],
  children: (o) => o.props.Group ?? [],
  build: (o, ctx) => {
    const shapes = (o.props.Group ?? []).filter((n) => ctx.has(n) && ctx.result(n).shape).map((n) => ctx.shape(n));
    if (!shapes.length) return {};
    return { shape: placeShape(compound(ctx.R, shapes), o.props.Placement) };
  },
});

const linksTo = (doc, name) => doc.list().filter((o) => o.type === 'app.link' && !o.props.LinkedDocument && o.props.LinkedObject === name).map((o) => o.name);
const linkOf = (app) => { const o = app.doc()?.get(app.selectedObjects()[0]); return o?.type === 'app.link' ? o : null; };

async function makeLink(app, { sub = false } = {}) {
  const doc = app.doc(); const sel = app.selection();
  const made = [];
  for (const s of sel.filter((x, i) => sel.findIndex((y) => y.obj === x.obj && (sub ? y.sub === x.sub : true)) === i)) {
    const name = await app.create('app.link', { props: { LinkedObject: s.obj, LinkedSub: sub ? s.sub : '' }, label: `${doc.get(s.obj)?.label ?? s.obj}${sub && s.sub ? `.${s.sub}` : ''} (link)` });
    if (name) made.push(name);
  }
  if (made.length) app.select(made);
  return made;
}

/** A link to an object of another open document (chosen from a list). */
async function makeExternalLink(app) {
  const others = app.openDocs().filter((d) => !d.active);
  if (!others.length) { app.notify('info', tr(app, '다른 열린 문서가 없습니다.', 'No other open document.')); return null; }
  const v1 = await app.form({ ko: '다른 문서에 링크', en: 'Link to another document', icon: 'linkExternal', fields: [{ key: 'doc', kind: 'enum', ko: '문서', en: 'Document', options: others.map((d) => d.label), value: others[0].label }] });
  if (!v1) return null;
  const src = others.find((d) => d.label === v1.doc);
  const objs = src.doc.list().filter((o) => src.doc.results.get(o.name)?.shape);
  if (!objs.length) { app.notify('info', tr(app, '그 문서에 모양이 있는 객체가 없습니다.', 'That document has no objects with a shape.')); return null; }
  const v2 = await app.form({ ko: '링크할 객체', en: 'Object to link', icon: 'linkExternal', fields: [{ key: 'obj', kind: 'enum', ko: '객체', en: 'Object', options: objs.map((o) => ({ value: o.name, ko: o.label, en: o.label })), value: objs[0].name }] });
  if (!v2) return null;
  return app.create('app.link', { props: { LinkedDocument: src.label, LinkedObject: v2.obj }, label: `${src.doc.get(v2.obj)?.label ?? v2.obj} (${src.label})` });
}

/** Brings the object of an external link (and what it is built from) into this document; the link then points at the copy. */
function importLinks(app, names) {
  const doc = app.doc();
  let done = 0;
  for (const n of names) {
    const o = doc.get(n);
    if (o?.type !== 'app.link' || !o.props.LinkedDocument) continue;
    const src = app.openDocs().find((d) => d.label === o.props.LinkedDocument || d.name === o.props.LinkedDocument);
    if (!src?.doc.get(o.props.LinkedObject)) { app.notify('warning', tr(app, `${o.label}: 원본 문서가 열려 있지 않습니다.`, `${o.label}: the source document is not open.`)); continue; }
    const rename = app.insertObjects(doc, app.objectsWithDependencies(src.doc, [o.props.LinkedObject]), 'import link');
    const copy = rename.get(o.props.LinkedObject);
    doc.transact('import link', () => { doc.setProp(n, 'LinkedDocument', ''); doc.setProp(n, 'LinkedObject', copy); doc.setView(copy, 'Visibility', false); });
    done++;
  }
  app.scheduleRecompute(0);
  app.notify('info', tr(app, `링크 ${done}개를 가져왔습니다.`, `Imported ${done} links.`));
  return done;
}

C('link.make', 'linkObject', '링크 만들기', 'Make link', (app) => makeLink(app), { enabled: hasSel, tipKo: '고른 객체마다 그것을 따라가는 가벼운 링크를 만듭니다(위치·색은 따로).', tipEn: 'Makes a light link to each selected object (with its own placement and colour).' });
C('link.makeRelative', 'linkRelative', '부분 링크 만들기', 'Make sub-link', (app) => makeLink(app, { sub: true }), { enabled: (app) => app.selection().some((s) => s.sub), tipKo: '고른 면·모서리·꼭짓점만 가리키는 링크를 만듭니다.', tipEn: 'Makes links to the selected faces, edges and vertices only.' });
C('link.makeExternal', 'linkExternal', '다른 문서에 링크…', 'Link to another document…', (app) => makeExternalLink(app), { enabled: (app) => app.hasDoc() && app.openDocs().length > 1, tipKo: '다른 열린 문서의 객체를 따라가는 링크를 만듭니다.', tipEn: 'Makes a link to an object of another open document.' });
C('link.makeGroup', 'linkGroup', '링크 그룹 만들기', 'Make link group', async (app) => {
  const names = await makeLink(app);
  if (!names.length) return null;
  const doc = app.doc(); let g = null;
  app.transact('link group', () => { g = doc.addObject('app.linkGroup', { label: 'LinkGroup' }); doc.setProp(g.name, 'Group', names); for (const n of names) doc.setView(n, 'Visibility', false); });
  app.select([g.name]);
  return g.name;
}, { enabled: hasSel, tipKo: '고른 객체들의 링크를 한 그룹으로 묶어 함께 옮길 수 있게 합니다.', tipEn: 'Puts links to the selected objects in one group that moves them together.' });
C('link.replace', 'linkReplace', '링크로 바꾸기', 'Replace with link', async (app) => {
  const doc = app.doc(); const [a, b] = app.selectedObjects();
  if (!a || !b) { app.notify('info', tr(app, '바꿀 객체와 그 자리에 둘 원본, 둘을 고르세요.', 'Select the object to replace and then the source to link.')); return null; }
  const name = await app.create('app.link', { props: { LinkedObject: b, ...(doc.get(a).props.Placement ? { Placement: doc.get(a).props.Placement } : {}) }, label: `${doc.get(b).label} (link)` });
  app.transact('replace with link', () => {
    for (const o of doc.list()) for (const key of ['Group', 'Objects']) if (Array.isArray(o.props[key]) && o.props[key].includes(a)) doc.setProp(o.name, key, o.props[key].map((n) => (n === a ? name : n)));
    doc.setView(a, 'Visibility', false);
  });
  app.select([name]);
  return name;
}, { enabled: (app) => app.selectedObjects().length === 2, tipKo: '처음 고른 객체를, 두 번째로 고른 객체의 링크로 바꿉니다(그룹 안 자리도).', tipEn: 'Replaces the first selected object by a link to the second (in its group too).' });
C('link.unlink', 'linkUnlink', '링크 풀기', 'Unlink', async (app) => {
  const doc = app.doc(); const made = [];
  const R = await app.kernel();
  for (const n of app.selectedObjects()) {
    const o = doc.get(n);
    const r = doc.results.get(n);
    if (o?.type !== 'app.link' || !r?.shape) continue;
    app.transact('unlink', () => { const c = doc.addObject('part.feature', { label: `${o.label} (copy)`, props: { Brep: brepText(R, r.shape) }, view: { ...o.view } }); made.push(c.name); doc.removeObjects([n]); });
  }
  app.select(made);
  return made;
}, { enabled: (app) => Boolean(linkOf(app)), tipKo: '링크를 원본의 지금 모양을 가진 보통 객체로 바꿉니다.', tipEn: 'Turns a link into a plain object with the source’s current shape.' });
C('link.import', 'linkImport', '링크 가져오기', 'Import link', (app) => importLinks(app, app.selectedObjects()), { enabled: (app) => app.selectedObjects().some((n) => app.doc().get(n)?.props?.LinkedDocument), tipKo: '다른 문서를 가리키는 고른 링크의 원본을 이 문서로 복사해 옵니다.', tipEn: 'Copies the source of the selected external links into this document.' });
C('link.importAll', 'linkImportAll', '링크 모두 가져오기', 'Import all links', (app) => importLinks(app, app.doc().list().filter((o) => o.type === 'app.link' && o.props.LinkedDocument).map((o) => o.name)), { enabled: (app) => Boolean(app.doc()?.list().some((o) => o.type === 'app.link' && o.props.LinkedDocument)), tipKo: '다른 문서를 가리키는 링크의 원본을 모두 이 문서로 복사해 옵니다.', tipEn: 'Copies the sources of all external links into this document.' });
C('link.selectLinked', 'linkSelectTarget', '원본 고르기', 'Select linked object', (app) => { const o = linkOf(app); if (o && !o.props.LinkedDocument) app.select([o.props.LinkedObject]); }, { enabled: (app) => Boolean(linkOf(app) && !linkOf(app).props.LinkedDocument), tipKo: '링크가 가리키는 객체를 고릅니다.', tipEn: 'Selects the object the link points at.' });
C('link.selectFinal', 'linkSelectDeepest', '맨 끝 원본 고르기', 'Select deepest linked object', (app) => {
  const doc = app.doc(); let o = linkOf(app); let guard = 0;
  while (o?.type === 'app.link' && !o.props.LinkedDocument && doc.get(o.props.LinkedObject) && guard++ < 50) o = doc.get(o.props.LinkedObject);
  if (o) app.select([o.name]);
}, { enabled: (app) => Boolean(linkOf(app)), tipKo: '링크의 링크를 끝까지 따라가 맨 처음 원본을 고릅니다.', tipEn: 'Follows links of links to the first source and selects it.' });
C('link.selectAll', 'linkSelectAll', '이 원본의 링크 모두 고르기', 'Select all links', (app) => { const doc = app.doc(); app.select(app.selectedObjects().flatMap((n) => linksTo(doc, n))); }, { enabled: (app) => app.selectedObjects().some((n) => linksTo(app.doc(), n).length), tipKo: '고른 객체를 가리키는 링크를 모두 고릅니다.', tipEn: 'Selects every link that points at the selected object.' });

// ───────────────────────── units calculator

const CALC_UNITS = [...Object.keys(LENGTH_UNITS).filter((u) => !/["'′″]/.test(u)), ...Object.keys(ANGLE_UNITS).filter((u) => !/["'′″°]/.test(u)), ...Object.keys(OTHER_UNITS)];

/** "12.5 in" → `to` ('mm'): the number, or an error word. Kinds must match (length ↔ length …). */
export function convertUnits(text, to) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([^\s\d].*)?\s*$/i.exec(String(text ?? '').replace(/,/g, '.'));
  if (!m) return { error: 'number' };
  const from = unitOf((m[2] ?? '').trim() || to);
  const target = unitOf(to);
  if (!from || !target) return { error: 'unit' };
  if (from.kind !== target.kind) return { error: 'kind' };
  return { value: (Number(m[1]) * from.k) / target.k, kind: from.kind };
}

C('tools.unitsCalc', 'unitsCalc', '단위 계산기…', 'Units calculator…', (app) => {
  const show = (values) => {
    const r = convertUnits(values.input, values.to);
    const text = r.error ? tr(app, { number: '수를 읽을 수 없음', unit: '모르는 단위', kind: '종류가 다른 단위' }[r.error], { number: 'not a number', unit: 'unknown unit', kind: 'units of different kinds' }[r.error]) : `${Number(r.value.toPrecision(10))} ${values.to}`;
    values.result = text;
    const el = document.querySelector('[data-task-field="result"]');
    if (el) el.value = text;
    return text;
  };
  const values = { input: '1 in', to: 'mm' };
  return app.form({
    ko: '단위 계산기', en: 'Units calculator', icon: 'unitsCalc',
    fields: [
      { key: 'input', kind: 'string', ko: '값과 단위', en: 'Value and unit', value: values.input, tipKo: '예: 12.5 in, 3 ft, 45 deg, 2 kN', tipEn: 'For example 12.5 in, 3 ft, 45 deg, 2 kN' },
      { key: 'to', kind: 'enum', ko: '바꿀 단위', en: 'Convert to', options: CALC_UNITS, value: 'mm' },
      { key: 'result', kind: 'string', ko: '결과', en: 'Result', value: show({ ...values }) },
    ],
    onChange: (key, value, all) => { if (key !== 'result') show(all); },
  });
}, { tipKo: '값을 다른 단위로 바꿔 보여 줍니다(길이·각도·질량·힘·압력…).', tipEn: 'Converts a value to another unit (length, angle, mass, force, pressure …).' });

// ───────────────────────── double-click edit mode

for (const [mode, icon, ko, en, tipKo, tipEn] of [
  ['default', 'editModeDefault', '기본 편집', 'Default edit mode', '두 번 누르면 객체의 편집기(스케치·작업 패널)를 엽니다.', 'A double click opens the object’s editor (sketch, task panel).'],
  ['transform', 'editModeTransform', '배치 편집', 'Transform edit mode', '두 번 누르면 배치(위치·회전) 창을 엽니다.', 'A double click opens the placement dialog.'],
  ['cutting', 'editModeCutting', '자르기 편집', 'Cutting edit mode', '두 번 누르면 객체 가운데를 지나는 단면으로 자릅니다.', 'A double click cuts the view through the object’s middle.'],
  ['color', 'editModeColor', '색 편집', 'Color edit mode', '두 번 누르면 색 고르기 창을 엽니다.', 'A double click opens the colour picker.'],
]) C(`std.editMode.${mode}`, icon, ko, en, (app) => app.updateSettings({ userEditMode: mode }), { checked: (app) => (app.settings().userEditMode ?? 'default') === mode, tipKo, tipEn });

// ───────────────────────── help: scripting reference, problem report, safe mode

C('help.scripting', 'scriptingRef', '스크립트 API 설명', 'Scripting reference', (app) => {
  try { localStorage.setItem('myopencad.docSection', JSON.stringify({ kind: 'guide', ko: 'api-한눈에-보기', en: 'api-overview', at: Date.now() })); } catch { /* opens at the top */ }
  return app.openDocWindow('guide');
}, { tipKo: '설명서의 Python·JavaScript 스크립트 API 장을 엽니다.', tipEn: 'Opens the guide at the Python and JavaScript scripting API.' });

/** The text of a problem report: version, system, workbench, document, the last report lines. */
export function problemReport(info) {
  return [
    `MyOpenCAD ${info.version}`,
    `OS / browser: ${info.agent}`,
    `Language: ${info.language} · Workbench: ${info.workbench ?? '-'} · Safe mode: ${info.safe ? 'yes' : 'no'}`,
    `Document: ${info.doc ?? '-'} (${info.objects ?? 0} objects)`,
    '',
    'What happened:',
    '',
    'What I expected:',
    '',
    'Steps:',
    '1.',
    '',
    'Recent messages:',
    ...(info.log ?? []).slice(-20).map((l) => `  ${l}`),
  ].join('\n');
}

C('help.reportProblem', 'reportProblem', '문제 보고서…', 'Report a problem…', async (app) => {
  const doc = app.doc();
  const text = problemReport({
    version: app.version(), agent: navigator.userAgent, language: app.language(), workbench: app.workbench?.(), safe: app.safeMode(),
    doc: doc?.label, objects: doc?.list().length, log: [...document.querySelectorAll('.report-line, [data-report-line]')].map((e) => e.textContent.trim()).filter(Boolean),
  });
  const v = await app.form({ ko: '문제 보고서', en: 'Problem report', icon: 'reportProblem', fields: [{ key: 'note', kind: 'note', ko: '내용을 채운 뒤 확인을 누르면 클립보드에 복사됩니다. 개발자에게 보낼 때 붙여 넣으세요.', en: 'Fill it in and press OK to copy it; paste it where you send it.' }, { key: 'text', kind: 'text', rows: 18, ko: '보고서', en: 'Report', value: text }] });
  if (!v) return null;
  try { await navigator.clipboard.writeText(v.text); app.notify('info', tr(app, '보고서를 클립보드에 복사했습니다.', 'Copied the report to the clipboard.')); } catch { app.report(v.text, 'log'); app.showReport(); }
  return v.text;
}, { tipKo: '버전·시스템·최근 메시지를 담은 문제 보고서를 만들어 복사합니다.', tipEn: 'Makes a problem report with the version, system and recent messages, and copies it.' });

C('help.safeMode', 'safeMode', '안전 모드로 다시 시작', 'Restart in safe mode', async (app) => {
  if (app.safeMode()) { location.href = location.pathname; return; }
  const choice = await app.ask({ icon: 'safeMode', title: tr(app, '안전 모드', 'Safe mode'), message: tr(app, '추가 기능을 끄고 기본 설정으로 다시 시작합니다(저장된 설정은 그대로 남습니다). 저장하지 않은 내용은 잃습니다. 계속할까요?', 'Restarts with add-ons off and default settings (your saved settings stay as they are). Unsaved work is lost. Go on?'), buttons: [{ id: 'cancel', label: tr(app, '취소', 'Cancel') }, { id: 'ok', label: tr(app, '다시 시작', 'Restart'), primary: true }] });
  if (choice !== 'ok') return;
  const url = new URL(location.href); url.searchParams.set('safe', '1'); location.href = url.toString();
}, { checked: (app) => app.safeMode(), tipKo: '추가 기능 없이 기본 설정으로 다시 시작합니다(문제 찾기용). 다시 누르면 보통 모드로.', tipEn: 'Restarts without add-ons and with default settings, to find problems; again for the normal mode.' });

// ───────────────────────── menus

const menu = (id) => [...STD_MENUS.before, ...STD_MENUS.after].find((m) => m.id === id);
const after = (items, anchor, add) => { const i = items.indexOf(anchor); items.splice(i < 0 ? items.length : i + 1, 0, ...add); };

after(menu('edit').items, 'std.clearSelection', [
  { sub: { ko: '선택', en: 'Selection', icon: 'boxSelect', items: ['sel.box', 'sel.boxElement', 'sel.clarify', '-', 'sel.back', 'sel.forward', '-', 'sel.instances', 'sel.boundingBox', 'sel.sendToConsole'] } },
]);
after(menu('edit').items, 'std.forceRecompute', ['std.skipRecompute', 'std.toggleFreeze']);
after(menu('edit').items, 'std.expression', [{ sub: { ko: '두 번 누를 때', en: 'Double-click edit mode', icon: 'editModeDefault', items: ['std.editMode.default', 'std.editMode.transform', 'std.editMode.cutting', 'std.editMode.color'] } }]);
const viewItems = menu('view').items;
const std = viewItems.find((x) => x?.sub?.en === 'Standard views');
std.sub.items.push('-', 'view.home', 'view.setHome', '-', 'view.rotateLeft', 'view.rotateRight');
after(viewItems, 'view.zoomOut', ['view.boxZoom', { sub: { ko: '카메라', en: 'Cameras', icon: 'cameraSave', items: ['view.storeView', 'view.recallView', '-', 'view.saveCamera', 'view.restoreCamera', '-', 'view.copyCamera'] } },
  { sub: { ko: '입체 보기', en: 'Stereo', icon: 'stereoAnaglyph', items: ['view.stereo.off', 'view.stereo.anaglyph', 'view.stereo.rows', 'view.stereo.columns'] } }, 'view.fullscreen']);
after(viewItems, 'view.isolate', ['view.showSelection', 'view.hideAll', 'view.toggleAll', 'view.toggleSelectable', 'view.toggleTransparency', 'view.randomColor']);
after(viewItems, 'view.startPage', [{ sub: { ko: '트리', en: 'Tree view actions', icon: 'treeReveal', items: ['tree.reveal', 'tree.expandSel', 'tree.collapseSel', '-', 'tree.preselect', 'tree.recordSel', 'tree.allDocs'] } }]);
after(menu('tools').items, 'tools.colorPick', ['tools.unitsCalc', '-', 'std.group', 'std.textDocument',
  { sub: { ko: '링크', en: 'Links', icon: 'linkObject', items: ['link.make', 'link.makeRelative', 'link.makeExternal', 'link.makeGroup', 'link.replace', 'link.unlink', '-', 'link.import', 'link.importAll', '-', 'link.selectLinked', 'link.selectFinal', 'link.selectAll'] } }]);
after(menu('window').items, 'window.newWindow', ['window.fullscreen']);
after(menu('help').items, 'help.tutorial', ['help.scripting']);
after(menu('help').items, 'help.shortcuts', ['help.reportProblem', 'help.safeMode']);
