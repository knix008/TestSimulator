// More common commands: the macro debugger (breakpoints, steps, the variables at a stop), moving and turning an
// object with a handle in the 3D view, images mapped on surfaces, more 3D views of a document (docked,
// undocked, fullscreen, tiled or cascaded), Customize (shortcuts and toolbars of the user's own) and the
// document utility (a document as a folder of files in a zip, and back).
import * as THREE from 'three';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { defineCommand, COMMANDS, commandLabel } from './registry.js';
import { normalizePlacement, placementMatrix, inverse, multiply } from '../core/placement.js';
import { isShortcut } from '../domain/settings.js';
import { STD_MENUS } from './std.js';

const hasDoc = (app) => app.hasDoc();
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const C = (id, icon, ko, en, run, extra = {}) => defineCommand(id, { icon, ko, en, run, ...extra });
const placed = (app) => { const n = app.selectedObjects(); return n.length === 1 && Boolean(app.doc()?.get(n[0])?.props?.Placement); };

// ───────────────────────── the macro debugger

const dbg = (app) => app.python?.debug ?? null;
const dbgState = (app) => dbg(app)?.state() ?? { running: false, paused: null, breakpoints: [], editor: false };
const canStep = (app) => Boolean(dbg(app)) && (Boolean(dbgState(app).paused) || !dbgState(app).running);
C('macro.startDebug', 'macroDebug', '매크로 디버그', 'Debug macro', (app) => dbg(app)?.start(), { enabled: (app) => Boolean(dbg(app)), tipKo: '매크로 편집기의 Python 매크로를 중단점에서 멈추며 실행합니다(멈춰 있으면 계속).', tipEn: "Runs the macro editor's Python macro, stopping at breakpoints (continues when stopped)." });
C('macro.stepOver', 'debugStepOver', '다음 줄', 'Step over', (app) => dbg(app)?.step('over'), { key: 'F10', enabled: canStep, tipKo: '다음 줄까지 실행합니다(함수 안으로는 들어가지 않음).', tipEn: 'Runs to the next line (without going into functions).' });
C('macro.stepInto', 'debugStepInto', '안으로 들어가기', 'Step into', (app) => dbg(app)?.step('into'), { enabled: canStep, tipKo: '다음 줄까지 실행하되 부르는 함수 안으로 들어갑니다.', tipEn: 'Runs to the next line, going into the functions it calls.' });
C('macro.stepOut', 'debugStepOut', '밖으로 나가기', 'Step out', (app) => dbg(app)?.step('out'), { enabled: (app) => Boolean(dbgState(app).paused), tipKo: '지금 함수를 끝내고 부른 곳에서 멈춥니다.', tipEn: 'Finishes the current function and stops where it was called.' });
C('macro.toggleBreakpoint', 'debugBreakpoint', '중단점 놓기/빼기', 'Toggle breakpoint', (app) => dbg(app)?.toggleBreakpoint(), { key: 'F9', enabled: (app) => dbgState(app).editor, tipKo: '매크로 편집기의 커서 줄에 중단점을 놓거나 뺍니다(줄 번호를 눌러도 됨).', tipEn: "Sets or clears a breakpoint at the macro editor's caret line (or click a line number)." });
C('macro.stopDebug', 'debugStop', '디버그 끝내기', 'Stop debugging', (app) => dbg(app)?.stop(), { key: 'Shift+F6', enabled: (app) => dbgState(app).running, tipKo: '디버그 중인 매크로를 멈춥니다.', tipEn: 'Stops the macro being debugged.' });

// ───────────────────────── transform with a handle in the 3D view

/** A placement → the handle's position and quaternion ([x, y, z, w]). */
export function placementToGizmo(p) {
  const { base, axis, angle } = normalizePlacement(p);
  const h = (angle * Math.PI) / 360; const s = Math.sin(h);
  return { position: [...base], quaternion: [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)] };
}
/** The handle's position and quaternion → a placement (axis, angle in degrees). */
export function gizmoToPlacement({ position, quaternion }) {
  let [x, y, z, w] = quaternion;
  const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const angle = (2 * Math.acos(Math.min(1, w)) * 180) / Math.PI;
  const s = Math.hypot(x, y, z);
  return normalizePlacement({ base: [...position], axis: s > 1e-12 ? [x / s, y / s, z / s] : [0, 0, 1], angle: s > 1e-12 ? angle : 0 });
}

async function transformManip(app) {
  const doc = app.doc(); const vp = app.viewport;
  const name = app.selectedObjects()[0];
  const start = normalizePlacement(doc.get(name).props.Placement);
  let current = start;
  const back = placementMatrix(inverse(start));
  const preview = (p) => { const m = multiply(placementMatrix(p), back); vp.setBodyMatrix(name, new THREE.Matrix4().set(...m)); };
  const g = placementToGizmo(start);
  const gizmo = vp.startGizmo({ ...g, mode: 'translate', space: 'world', onChange: (s) => { current = gizmoToPlacement(s); preview(current); } });
  const before = app.viewTool;
  app.viewTool = gizmo.tool;
  let v;
  try {
    v = await app.form({ ko: '끌어서 옮기기·돌리기', en: 'Transform', icon: 'transformManip', fields: [
      { key: 'mode', kind: 'enum', ko: '손잡이', en: 'Handle', value: 'translate', options: [{ value: 'translate', ko: '옮기기 (화살표·면)', en: 'Move (arrows, planes)' }, { value: 'rotate', ko: '돌리기 (고리)', en: 'Turn (rings)' }] },
      { key: 'space', kind: 'enum', ko: '방향', en: 'Directions', value: 'world', options: [{ value: 'world', ko: '세계 축', en: 'World axes' }, { value: 'local', ko: '객체 축', en: 'Object axes' }] },
      { key: 'snap', kind: 'length', ko: '옮기기 단위 (0: 없음)', en: 'Move step (0: none)', value: 0, min: 0 },
      { key: 'snapAngle', kind: 'angle', ko: '돌리기 단위 (0: 없음)', en: 'Turn step (0: none)', value: 0, min: 0, max: 180 },
      { key: 'note', kind: 'note', ko: '3D 보기에서 손잡이를 끄세요. 확인하면 배치가 바뀌고, 취소하면 그대로입니다.', en: 'Drag the handle in the 3D view. OK sets the placement; Cancel leaves it as it was.' },
    ], onChange: (key, value, values) => {
      if (key === 'mode') gizmo.setMode(value);
      if (key === 'space') gizmo.setSpace(value);
      if (key === 'snap' || key === 'snapAngle') gizmo.setSnap(Number(values.snap) || 0, Number(values.snapAngle) || 0);
    } });
  } finally {
    vp.stopGizmo();
    app.viewTool = before ?? null;
  }
  vp.setBodyMatrix(name, new THREE.Matrix4());
  if (!v) { app.syncScene?.(); return null; }
  app.transact('transform', () => doc.setProp(name, 'Placement', current));
  return current;
}
C('std.transformManip', 'transformManip', '끌어서 옮기기·돌리기', 'Transform', (app) => transformManip(app), { enabled: (app) => placed(app) && Boolean(app.viewport), tipKo: '고른 객체를 3D 보기의 화살표·고리 손잡이로 끌어 옮기고 돌립니다.', tipEn: 'Moves and turns the selected object by dragging arrow and ring handles in the 3D view.' });

// ───────────────────────── texture mapping

const MAX_TEXTURE = 6 * 1024 * 1024;
const dataUrlOf = (bytes, name) => {
  const ext = String(name).split('.').pop().toLowerCase();
  const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml' }[ext] ?? 'image/png';
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
};
async function textureMapping(app) {
  const doc = app.doc(); const names = app.selectedObjects();
  const old = doc.get(names[0])?.view?.Texture ?? null;
  let url = old?.url ?? null; let file = old?.name ?? '';
  if (!url) {
    const [f] = await app.openFilesWith({ accept: 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg' });
    if (!f) return null;
    if (f.bytes.length > MAX_TEXTURE) { app.notify('error', tr(app, '그림이 너무 큽니다 (6 MB 까지).', 'The image is too large (up to 6 MB).')); return null; }
    url = dataUrlOf(f.bytes, f.name); file = f.name;
  }
  const v = await app.form({ ko: '그림 입히기', en: 'Texture mapping', icon: 'textureMap', fields: [
    { key: 'file', kind: 'note', ko: `그림: ${file || '(이름 없음)'}`, en: `Image: ${file || '(unnamed)'}` },
    { key: 'change', kind: 'bool', ko: '다른 그림 고르기', en: 'Choose another image', value: false },
    { key: 'mode', kind: 'enum', ko: '입히는 방법', en: 'Projection', value: old?.mode ?? 'box', options: [{ value: 'box', ko: '상자 (면마다 가까운 축)', en: 'Box (nearest axis per face)' }, { value: 'planar', ko: '평면 (XY)', en: 'Planar (XY)' }, { value: 'cylinder', ko: '원통 (Z 둘레)', en: 'Cylinder (round Z)' }] },
    { key: 'size', kind: 'length', ko: '그림 한 장의 크기', en: 'Image size', value: old?.size ?? 50, min: 0.01 },
    { key: 'angle', kind: 'angle', ko: '돌리기', en: 'Rotation', value: old?.angle ?? 0 },
    { key: 'remove', kind: 'bool', ko: '그림 빼기', en: 'Remove the texture', value: false },
  ] });
  if (!v) return null;
  if (v.remove) { app.transact('texture', () => { for (const n of names) doc.setView(n, 'Texture', null); }); app.syncScene?.(); return null; }
  if (v.change) {
    const [f] = await app.openFilesWith({ accept: 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg' });
    if (f && f.bytes.length <= MAX_TEXTURE) { url = dataUrlOf(f.bytes, f.name); file = f.name; }
  }
  const tex = { url, name: file, mode: v.mode, size: Math.max(0.01, Number(v.size) || 50), angle: Number(v.angle) || 0 };
  app.transact('texture', () => { for (const n of names) doc.setView(n, 'Texture', tex); });
  app.syncScene?.();
  return tex;
}
C('view.textureMapping', 'textureMap', '그림 입히기…', 'Texture mapping…', (app) => textureMapping(app), { enabled: (app) => app.hasDoc() && app.selectedObjects().length > 0, tipKo: '고른 객체의 면에 그림(나무결·로고 …)을 입힙니다. 문서에 함께 저장됩니다.', tipEn: 'Maps an image (wood grain, a logo …) on the faces of the selected objects; kept in the document.' });

// ───────────────────────── more 3D views

const vw = (app) => app.viewWindows;
const activeWin = (app) => vw(app)?.active ?? null;
const setWinMode = (app, mode) => {
  const w = activeWin(app);
  if (w) { vw(app).setMode(w, mode); return w.id; }
  return vw(app).create(app.doc(), { mode })?.id ?? null;
};
C('view.create', 'viewCreate', '새 3D 보기', 'New 3D view', (app) => vw(app).create(app.doc())?.id ?? null, { enabled: hasDoc, tipKo: '이 문서를 보는 3D 보기 창을 하나 더 엽니다(카메라·표시가 따로).', tipEn: 'Opens one more 3D view window on this document (its own camera and display).' });
C('view.dock', 'viewDock', '붙이기', 'Docked', (app) => setWinMode(app, 'docked'), { enabled: (app) => Boolean(activeWin(app)), checked: (app) => activeWin(app)?.mode === 'docked', tipKo: '3D 보기 창을 3D 영역 안에 붙입니다.', tipEn: 'Docks the 3D view window inside the 3D area.' });
C('view.undock', 'viewUndock', '떼어 내기', 'Undocked', (app) => setWinMode(app, 'undocked'), { enabled: hasDoc, checked: (app) => activeWin(app)?.mode === 'undocked', tipKo: '3D 보기 창을 떼어 내 프로그램 위 어디로든 옮길 수 있게 합니다(없으면 새로 엶).', tipEn: 'Undocks the 3D view window so it floats anywhere over the program (opens one when there is none).' });
C('view.winFullscreen', 'viewWinFull', '창 전체 화면', 'Fullscreen window', (app) => setWinMode(app, activeWin(app)?.mode === 'fullscreen' ? 'docked' : 'fullscreen'), { enabled: hasDoc, checked: (app) => activeWin(app)?.mode === 'fullscreen', tipKo: '3D 보기 창이 프로그램 창 전체를 덮습니다(다시 누르거나 Esc 로 되돌림).', tipEn: 'The 3D view window covers the whole program window (again or Esc to undo).' });
C('window.tile', 'windowsTile', '바둑판 배열', 'Tile', (app) => vw(app).tile(), { enabled: (app) => app.docCount() > 0, tipKo: '3D 보기 창을 나란히 늘어놓습니다(없으면 열린 문서마다 하나씩 엶).', tipEn: 'Lays the 3D view windows side by side (opens one per open document when there are none).' });
C('window.cascade', 'windowsCascade', '계단식 배열', 'Cascade', (app) => vw(app).cascade(), { enabled: (app) => app.docCount() > 0, tipKo: '3D 보기 창을 조금씩 비켜 겹쳐 놓습니다.', tipEn: 'Stacks the 3D view windows, each a step down and right.' });
C('window.closeViews', 'viewCloseAll', '3D 보기 창 모두 닫기', 'Close 3D view windows', (app) => { const n = vw(app).list.length; vw(app).closeAll(); return n; }, { enabled: (app) => Boolean(vw(app)?.list.length), tipKo: '더 연 3D 보기 창을 모두 닫습니다(본 3D 보기는 그대로).', tipEn: 'Closes every extra 3D view window (the main 3D view stays).' });
// Esc ends a fullscreen view window.
globalThis.document?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const fs = globalThis.document.querySelector('.view-win[data-mode="fullscreen"]');
  if (!fs) return;
  fs.querySelector('[data-view-win-act="fullscreen"]')?.click();
  e.stopPropagation();
}, true);

// ───────────────────────── Customize: shortcuts and toolbars

/** The commands one can bind or put on a toolbar: [{ id, label }], by label. */
export function customizableCommands(language) {
  return [...COMMANDS.values()].filter((c) => c.run && c.icon && !c.id.startsWith('custom:')).map((c) => ({ id: c.id, label: commandLabel(c, language), key: c.key ?? '' }))
    .sort((a, b) => a.label.localeCompare(b.label, language));
}
/** A shortcut as typed (any case, spaces) → as the commands write it, or null. */
export function normalizeShortcut(text) {
  const parts = String(text ?? '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const key = parts.pop();
  const mods = parts.map((m) => ({ ctrl: 'Ctrl', control: 'Ctrl', shift: 'Shift', alt: 'Alt', cmd: 'Ctrl' })[m.toLowerCase()] ?? m);
  const order = ['Ctrl', 'Shift', 'Alt'].filter((m) => mods.includes(m));
  const k = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
  const out = [...order, /^f\d+$/i.test(key) ? key.toUpperCase() : k].join('+');
  return isShortcut(out) && order.length === mods.length ? out : null;
}
/** The toolbar text of the Customize dialog ("id  # label" lines) → command ids that exist. */
export function parseToolbarItems(text) {
  return String(text ?? '').split('\n').map((l) => l.replace(/#.*$/, '').trim()).filter((id) => id === '-' || COMMANDS.has(id));
}

async function customize(app) {
  const L = app.language();
  const list = customizableCommands(L);
  const s = app.settings();
  const toolbars = s.customToolbars ?? [];
  const lineOf = (id) => `${id}  # ${commandLabel(COMMANDS.get(id), L)}`;
  const field = (key) => globalThis.document?.querySelector(`[data-task-field="${key}"]`);
  const v = await app.form({ ko: '사용자 정의', en: 'Customize', icon: 'customize', fields: [
    { key: 'h1', kind: 'heading', ko: '단축키', en: 'Keyboard' },
    { key: 'command', kind: 'enum', ko: '명령', en: 'Command', value: list[0]?.id, options: list.map((c) => ({ value: c.id, ko: `${c.label}${c.key ? `  (${c.key})` : ''}`, en: `${c.label}${c.key ? `  (${c.key})` : ''}` })) },
    { key: 'key', kind: 'string', ko: '단축키 (예: Ctrl+Shift+K, 비우면 없음)', en: 'Shortcut (e.g. Ctrl+Shift+K, empty for none)', value: list[0]?.key ?? '' },
    { key: 'resetKeys', kind: 'bool', ko: '모든 단축키를 처음대로', en: 'Reset every shortcut', value: false },
    { key: 'h2', kind: 'heading', ko: '도구 모음', en: 'Toolbars' },
    { key: 'toolbar', kind: 'enum', ko: '도구 모음', en: 'Toolbar', value: toolbars[0]?.id ?? 'new', options: [...toolbars.map((t) => ({ value: t.id, ko: t.name, en: t.name })), { value: 'new', ko: '(새 도구 모음)', en: '(new toolbar)' }] },
    { key: 'tbName', kind: 'string', ko: '이름', en: 'Name', value: toolbars[0]?.name ?? tr(app, '내 도구', 'My tools') },
    { key: 'tbItems', kind: 'text', rows: 8, ko: '명령 (한 줄에 하나, - 는 구분선)', en: 'Commands (one per line, - for a separator)', value: (toolbars[0]?.items ?? ['std.new', 'std.open', 'std.save']).map(lineOf).join('\n') },
    { key: 'addCommand', kind: 'bool', ko: '위에서 고른 명령을 이 도구 모음에 더하기', en: 'Add the command chosen above to this toolbar', value: false },
    { key: 'tbDelete', kind: 'bool', ko: '이 도구 모음 지우기', en: 'Delete this toolbar', value: false },
  ], onChange: (key, value, values) => {
    if (key === 'command') { const c = COMMANDS.get(value); values.key = c?.key ?? ''; const f = field('key'); if (f) f.value = values.key; }
    if (key === 'toolbar') {
      const t = toolbars.find((x) => x.id === value);
      values.tbName = t?.name ?? tr(app, '내 도구', 'My tools');
      values.tbItems = (t?.items ?? []).map(lineOf).join('\n');
      if (field('tbName')) field('tbName').value = values.tbName;
      if (field('tbItems')) field('tbItems').value = values.tbItems;
    }
    if (key === 'addCommand' && value && values.command) {
      values.tbItems = `${String(values.tbItems ?? '').replace(/\n*$/, '')}\n${lineOf(values.command)}`.replace(/^\n/, '');
      values.addCommand = false;
      if (field('tbItems')) field('tbItems').value = values.tbItems;
      const b = field('addCommand'); if (b) b.checked = false;
    }
  } });
  if (!v) return null;
  const out = { keys: [], conflicts: [], toolbar: null };
  // Shortcuts.
  let over = v.resetKeys ? {} : { ...(s.keyOverrides ?? {}) };
  const c = COMMANDS.get(v.command);
  if (c && !v.resetKeys) {
    const want = normalizeShortcut(v.key);
    if (want === null) app.notify('error', tr(app, `단축키 '${v.key}' 를 알 수 없습니다.`, `Unknown shortcut '${v.key}'.`));
    else if (want !== (c.key ?? '')) {
      for (const other of COMMANDS.values()) if (other.id !== c.id && want && other.key === want) { over[other.id] = ''; out.conflicts.push(other.id); }
      over[c.id] = want === (c.defaultKey ?? '') ? undefined : want;
      if (over[c.id] === undefined) delete over[c.id];
      out.keys.push([c.id, want]);
    }
  }
  // Toolbars.
  let bars = toolbars.map((t) => ({ ...t, items: [...t.items] }));
  if (v.tbDelete) bars = bars.filter((t) => t.id !== v.toolbar);
  else {
    const items = parseToolbarItems(v.tbItems);
    if (items.length) {
      const id = v.toolbar === 'new' ? `custom.${Math.max(0, ...bars.map((t) => Number(t.id.split('.')[1]) || 0)) + 1}` : v.toolbar;
      const bar = { id, name: String(v.tbName || id).slice(0, 60), items };
      bars = bars.some((t) => t.id === id) ? bars.map((t) => (t.id === id ? bar : t)) : [...bars, bar];
      out.toolbar = bar;
    }
  }
  app.updateSettings({ keyOverrides: over, customToolbars: bars });
  app.renderToolbar?.();
  if (out.conflicts.length) app.notify('info', tr(app, `같은 단축키를 쓰던 명령에서 뺐습니다: ${out.conflicts.map((id) => commandLabel(COMMANDS.get(id), L)).join(', ')}`, `Taken from the commands that had it: ${out.conflicts.map((id) => commandLabel(COMMANDS.get(id), L)).join(', ')}`));
  return out;
}
C('std.customize', 'customize', '사용자 정의…', 'Customize…', (app) => customize(app), { tipKo: '명령의 단축키를 바꾸고, 원하는 명령으로 나만의 도구 모음을 만듭니다.', tipEn: 'Changes the shortcuts of commands and makes toolbars of your own with the commands you choose.' });

// ───────────────────────── document utility: a document as files in a zip, and back

const README = 'MyOpenCAD document, extracted: Document.json holds the document (without its objects) and the order of the objects;\nobjects/ holds one JSON file per object. Edit them and rebuild the document with Tools > Document utility.\n';
/** A document → the files of its zip: Document.json (meta + object order) and objects/NNN-name.json. */
export function projectToFiles(doc) {
  const json = doc.toJSON();
  const { objects, ...head } = json;
  const files = { 'README.txt': strToU8(README), 'Document.json': strToU8(JSON.stringify({ ...head, order: objects.map((o) => o.name) }, null, 1)) };
  objects.forEach((o, i) => { files[`objects/${String(i + 1).padStart(3, '0')}-${o.name}.json`] = strToU8(JSON.stringify(o, null, 1)); });
  return files;
}
/** The files of an extracted document → its JSON (objects in the stored order, any others after). */
export function projectFromFiles(files) {
  const headFile = files['Document.json'];
  if (!headFile) throw new Error('Document.json missing');
  const head = JSON.parse(strFromU8(headFile));
  const objs = Object.entries(files).filter(([p]) => /^objects\/.+\.json$/i.test(p)).sort(([a], [b]) => a.localeCompare(b)).map(([, b]) => JSON.parse(strFromU8(b)));
  const byName = new Map(objs.map((o) => [o.name, o]));
  const order = (head.order ?? []).filter((n) => byName.has(n));
  const objects = [...order.map((n) => byName.get(n)), ...objs.filter((o) => !order.includes(o.name))];
  const { order: _order, ...rest } = head;
  return { ...rest, objects };
}

async function projectUtil(app) {
  const v = await app.form({ ko: '문서 도구', en: 'Document utility', icon: 'projectUtil', fields: [
    { key: 'action', kind: 'enum', ko: '할 일', en: 'Action', value: app.hasDoc() ? 'extract' : 'create', options: [{ value: 'extract', ko: '이 문서를 파일들로 풀기 (zip)', en: 'Extract this document to files (zip)' }, { value: 'create', ko: '풀어 둔 파일들로 문서 만들기', en: 'Create a document from extracted files' }] },
    { key: 'note', kind: 'note', ko: '풀면 객체마다 JSON 파일 하나가 됩니다. 글 편집기로 고친 뒤 다시 문서로 만들 수 있습니다.', en: 'Extracting writes one JSON file per object; edit them in a text editor and create the document again.' },
  ] });
  if (!v) return null;
  if (v.action === 'extract') {
    if (!app.hasDoc()) return null;
    const doc = app.doc();
    const zip = zipSync(projectToFiles(doc), { level: 6 });
    return app.saveFile(`${(doc.label || 'document').replace(/[\\/:*?"<>|]+/g, '_')}-files.zip`, zip, 'application/zip', 'zip');
  }
  const [f] = await app.openFilesWith({ accept: '.zip' });
  if (!f) return null;
  let json;
  try { json = projectFromFiles(unzipSync(f.bytes)); } catch (error) { app.notify('error', tr(app, `풀어 둔 문서 파일이 아닙니다: ${error.message}`, `Not an extracted document: ${error.message}`)); return null; }
  const tab = await app.openDocData(`${json.label || json.name || 'document'}.myocad`, JSON.stringify(json));
  return tab?.doc?.list().length ?? 0;
}
C('std.projectUtil', 'projectUtil', '문서 도구…', 'Document utility…', (app) => projectUtil(app), { tipKo: '문서를 객체별 JSON 파일 묶음(zip)으로 풀거나, 풀어 둔 파일들로 문서를 다시 만듭니다.', tipEn: 'Extracts a document to a zip of one JSON file per object, or creates a document from such files.' });

// ───────────────────────── menus

const menu = (id) => [...STD_MENUS.before, ...STD_MENUS.after].find((m) => m.id === id);
const after = (items, anchor, add) => { const i = items.indexOf(anchor); items.splice(i < 0 ? items.length : i + 1, 0, ...add); };

after(menu('macro').items, 'macro.stopScript', ['-', 'macro.startDebug', 'macro.stopDebug', 'macro.stepOver', 'macro.stepInto', 'macro.stepOut', 'macro.toggleBreakpoint']);
after(menu('edit').items, 'std.placement', ['std.transformManip']);
after(menu('view').items, 'view.demoMode', ['view.textureMapping']);
after(menu('window').items, 'window.newWindow', ['view.create', { sub: { ko: '문서 창', en: 'Document window', icon: 'viewWinMode', items: ['view.dock', 'view.undock', 'view.winFullscreen'] } }, 'window.tile', 'window.cascade', 'window.closeViews']);
after(menu('tools').items, 'tools.align', ['std.customize', 'std.projectUtil']);
