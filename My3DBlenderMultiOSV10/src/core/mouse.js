// What the mouse does in the 3D view: one table of button × modifier → action, instead of separate switches that can
// contradict each other. A preset fills the whole table; changing one cell makes it the user's own ("custom"). Everything
// that has to agree with it (the pointer code, the status bar's hints, Preferences) reads it from here.

export const BUTTONS = ['LEFT', 'MIDDLE', 'RIGHT', 'WHEEL'];
export const MODIFIERS = ['', 'SHIFT', 'CTRL', 'ALT'];

/** What a drag can do. */
export const DRAG_ACTIONS = {
  none: { en: 'Nothing', ko: '없음' },
  select: { en: 'Select', ko: '선택' },
  'select-add': { en: 'Add', ko: '선택 추가' },
  'select-sub': { en: 'Remove', ko: '선택 빼기' },
  lasso: { en: 'Lasso', ko: '올가미' },
  move: { en: 'Move it', ko: '끌어 옮기기' },
  orbit: { en: 'Orbit', ko: '보기 회전' },
  pan: { en: 'Pan', ko: '보기 이동' },
  zoom: { en: 'Zoom', ko: '확대·축소' },
};
/** What turning the wheel, or two fingers on a touchpad, can do. */
export const WHEEL_ACTIONS = {
  none: { en: 'Nothing', ko: '없음' },
  zoom: { en: 'Zoom', ko: '확대·축소' },
  orbit: { en: 'Orbit', ko: '보기 회전' },
  pan: { en: 'Pan', ko: '보기 이동' },
  'pan-x': { en: 'Pan X', ko: '좌우 이동' },
  'pan-y': { en: 'Pan Y', ko: '위아래 이동' },
  frame: { en: 'Frame', ko: '프레임 이동' },
};
export const actionsFor = (button) => (button === 'WHEEL' ? WHEEL_ACTIONS : DRAG_ACTIONS);
export const NAVIGATION = new Set(['orbit', 'pan', 'zoom']);

const table = (left, middle, right, wheel) => {
  const out = {};
  for (const [button, row] of [['LEFT', left], ['MIDDLE', middle], ['RIGHT', right], ['WHEEL', wheel]]) row.forEach((action, i) => { out[bindingKey(button, MODIFIERS[i])] = action; });
  return out;
};
export function bindingKey(button, modifier = '') { return modifier ? `${modifier}+${button}` : button; }

const SELECT_ROW = ['select', 'select-add', 'select-sub', 'orbit'];
const VIEW_ROW = ['orbit', 'pan', 'zoom', 'none'];
const WHEEL_ROW = ['zoom', 'pan-y', 'pan-x', 'frame'];

/** Ready-made tables. `select`: the button a click selects with. */
export const MOUSE_PRESETS = {
  standard: {
    en: 'Standard', ko: '기본', select: 'left',
    tipEn: 'Left selects and drags objects. Right or middle drag, or left on empty space, turns the view. Works with any mouse.', tipKo: '왼쪽은 선택과 물체 끌기. 오른쪽·가운데 끌기나 빈 곳을 왼쪽으로 끌면 보기 회전. 어떤 마우스에서도 됩니다.',
    bindings: table(SELECT_ROW, VIEW_ROW, VIEW_ROW, WHEEL_ROW),
  },
  classic: {
    en: 'Middle button', ko: '가운데 버튼', select: 'left',
    tipEn: 'Middle drag turns the view, the right button opens the menu and with Ctrl draws a lasso.', tipKo: '가운데 끌기로 보기를 회전하고, 오른쪽 버튼은 메뉴를 열며 Ctrl과 함께 끌면 올가미로 선택합니다.',
    bindings: table(SELECT_ROW, VIEW_ROW, ['none', 'none', 'lasso', 'none'], WHEEL_ROW),
  },
  rightselect: {
    en: 'Right-click select', ko: '오른쪽 클릭 선택', select: 'right',
    tipEn: 'Right click selects and right drag moves; a left click places the 3D cursor.', tipKo: '오른쪽 클릭으로 선택하고 끌어서 이동합니다. 왼쪽 클릭은 3D 커서를 놓습니다.',
    bindings: table(SELECT_ROW, VIEW_ROW, ['move', 'select-add', 'select-sub', 'none'], WHEEL_ROW),
  },
  alt: {
    en: 'Alt navigation', ko: 'Alt 방식', select: 'left',
    tipEn: 'Alt + left turns, Alt + middle moves, Alt + right zooms the view.', tipKo: 'Alt와 함께 왼쪽은 회전, 가운데는 이동, 오른쪽은 확대·축소입니다.',
    bindings: table(SELECT_ROW, ['pan', 'pan', 'zoom', 'pan'], ['none', 'none', 'none', 'zoom'], WHEEL_ROW),
  },
  cad: {
    en: 'CAD', ko: 'CAD 방식', select: 'left',
    tipEn: 'Middle drag moves the view, Shift + middle turns it.', tipKo: '가운데 끌기는 보기 이동, Shift + 가운데는 회전입니다.',
    bindings: table(SELECT_ROW, ['pan', 'orbit', 'zoom', 'none'], ['none', 'pan', 'zoom', 'none'], WHEEL_ROW),
  },
  touchpad: {
    en: 'Touchpad', ko: '터치패드', select: 'left',
    tipEn: 'Two fingers turn the view, with Shift they move it, a pinch zooms.', tipKo: '두 손가락으로 회전, Shift와 함께 이동, 오므리기로 확대·축소합니다.',
    bindings: table(SELECT_ROW, VIEW_ROW, ['none', 'none', 'none', 'none'], ['orbit', 'pan', 'zoom', 'frame']),
  },
};

/** Every option of the mouse besides the table, with its default. */
export const MOUSE_DEFAULTS = {
  mousePreset: 'standard', mouseBindings: null, selectButton: 'left',
  emptyDrag: 'object', objectDrag: 'move', objectGizmo: 'none', selectShape: 'box', circleRadius: 30, selectRadius: 14, dragThreshold: 4, clickEmptyDeselects: true, cycleOverlaps: true, doubleClickEdit: true, shiftRightCursor: true, wrapPointer: true,
  orbitStyle: 'turntable', orbitAround: 'selection', zoomToPointer: true, zoomAxis: 'vertical', invertZoom: false, invertOrbitX: false, invertOrbitY: false,
  orbitSpeed: 100, panSpeed: 100, zoomSpeed: 100, smoothView: 200,
};
export const option = (settings, key) => settings[key] ?? MOUSE_DEFAULTS[key];

/** The table in force: the preset's, or the user's own over it. */
export function bindingsOf(settings) {
  const preset = MOUSE_PRESETS[settings.mousePreset] ?? MOUSE_PRESETS.standard;
  return settings.mousePreset === 'custom' ? { ...MOUSE_PRESETS.standard.bindings, ...settings.mouseBindings } : preset.bindings;
}

export function applyMousePreset(settings, id) {
  if (id === 'custom') {
    settings.mouseBindings = { ...bindingsOf(settings) };
    settings.mousePreset = 'custom';
    return;
  }
  settings.mousePreset = MOUSE_PRESETS[id] ? id : 'standard';
  settings.mouseBindings = null;
  settings.selectButton = MOUSE_PRESETS[settings.mousePreset].select;
}

/** One cell changed: the table becomes the user's own. If it then equals a preset again, it is that preset. */
export function setBinding(settings, button, modifier, action) {
  if (!actionsFor(button)[action]) return false;
  const next = { ...bindingsOf(settings), [bindingKey(button, modifier)]: action };
  return adopt(settings, next);
}
export function setSelectButton(settings, value) {
  const bindings = { ...bindingsOf(settings) };
  settings.selectButton = value === 'right' ? 'right' : 'left';
  return adopt(settings, bindings);
}
function adopt(settings, next) {
  const same = Object.entries(MOUSE_PRESETS).find(([, p]) => p.select === (settings.selectButton ?? 'left') && Object.entries(p.bindings).every(([k, v]) => next[k] === v));
  settings.mousePreset = same ? same[0] : 'custom';
  settings.mouseBindings = same ? null : next;
  return true;
}

/** The three old switches (right drag navigates, Alt + left orbits, left drag orbits) as a table. Once, when settings load. */
export function migrateMouse(settings) {
  if (settings.mousePreset) return settings;
  const old = { right: settings.rightDragNav, alt: settings.emulate3, left: settings.leftDrag };
  delete settings.rightDragNav;
  delete settings.emulate3;
  delete settings.leftDrag;
  settings.mousePreset = 'standard';
  settings.selectButton ??= 'left';
  if (old.right === false) settings.mousePreset = 'classic';
  if (old.alt === false) setBinding(settings, 'LEFT', 'ALT', 'none');
  if (old.left === 'orbit') setBinding(settings, 'LEFT', '', 'orbit');
  return settings;
}

const NAMES = { 0: 'LEFT', 1: 'MIDDLE', 2: 'RIGHT' };
const modifierOf = (e) => (e.altKey ? 'ALT' : e.ctrlKey || e.metaKey ? 'CTRL' : e.shiftKey ? 'SHIFT' : '');

/**
 * What a drag with this button does. Alt stands for a missing middle button: where Alt + a button turns the view, adding
 * Shift moves it and Ctrl zooms, as the middle button does.
 */
export function dragAction(settings, e) {
  const button = NAMES[e.button];
  if (!button) return 'none';
  const action = bindingsOf(settings)[bindingKey(button, modifierOf(e))] ?? 'none';
  if (e.altKey && action === 'orbit') return e.shiftKey ? 'pan' : e.ctrlKey ? 'zoom' : 'orbit';
  return action;
}

/**
 * A left drag that begins on nothing (the floor, the background): 'orbit', with Ctrl 'pan', or null where it selects as the
 * table says. Shift + drag and B still select there. It gives way to a table of the user's own, and to a lasso or circle
 * chosen to select with. `emptyDrag`: 'object' (Object Mode only), 'all' (Edit and Pose Mode too), 'select' (never).
 */
export function emptyDragAction(settings, keys, mode) {
  const where = option(settings, 'emptyDrag');
  if (keys.button !== 0 || keys.altKey || keys.shiftKey || option(settings, 'selectShape') !== 'box') return null;
  if (!(mode === 'OBJECT' ? where !== 'select' : where === 'all')) return null;
  const b = bindingsOf(settings);
  if (keys.ctrlKey) return b['CTRL+LEFT'] === 'select-sub' ? 'pan' : null;
  return b.LEFT === 'select' ? 'orbit' : null;
}

/**
 * A left drag that begins on an object, in Object Mode: 'move' (the way the pointer goes, with Shift over the ground), with Ctrl 'rotate', or null where it selects
 * as the table says. B still draws a box there. It gives way to the same things as a drag on nothing. `objectDrag`: 'move' or 'select'.
 */
export function objectDragAction(settings, keys, mode) {
  if (mode !== 'OBJECT' || option(settings, 'objectDrag') !== 'move') return null;
  if (keys.button !== 0 || keys.altKey || (keys.shiftKey && keys.ctrlKey) || option(settings, 'selectShape') !== 'box') return null;
  const b = bindingsOf(settings);
  if (keys.shiftKey) return b['SHIFT+LEFT'] === 'select-add' ? 'move' : null;
  if (keys.ctrlKey) return b['CTRL+LEFT'] === 'select-sub' ? 'rotate' : null;
  return b.LEFT === 'select' ? 'move' : null;
}

/** Holds a drag to straight across or straight up and down while `on`: the way it first goes decides, afresh each time. */
export function createAxisLock(least = 4) {
  let [axis, x, y] = [null, 0, 0];
  return (dx, dy, on) => {
    if (!on) { [axis, x, y] = [null, 0, 0]; return [dx, dy]; }
    if (!axis) {
      x += dx; y += dy;
      if (Math.max(Math.abs(x), Math.abs(y)) < least) return [0, 0];
      axis = Math.abs(x) >= Math.abs(y) ? 'x' : 'y';
      return axis === 'x' ? [x, 0] : [0, y];
    }
    return axis === 'x' ? [dx, 0] : [0, dy];
  };
}

export function wheelAction(settings, e, pinch = e.ctrlKey && Math.abs(e.deltaY) < 50 && e.deltaMode === 0 && !Number.isInteger(e.deltaY)) {
  // A pinch on a touchpad arrives as Ctrl + wheel with small steps: always a zoom.
  if (pinch) return 'zoom';
  return bindingsOf(settings)[bindingKey('WHEEL', modifierOf(e))] ?? 'none';
}

/** In flat editors (nodes, UVs, curves, strips) there is nothing to turn: whatever turns or moves the 3D view moves them. */
export function flatAction(settings, e) {
  if (e.button === 0 && !e.altKey) return null;
  const action = dragAction(settings, e);
  if (action === 'zoom') return 'zoom';
  if (action === 'orbit' || action === 'pan') return 'pan';
  // The middle button moves a flat view whatever the 3D table says, or there would be no way to.
  return e.button === 1 ? 'pan' : null;
}

/** 'left' click selects, or 'right'. The other button's plain click: the cursor (right select) or the menu. */
export const clickRole = (settings, e) => {
  const select = option(settings, 'selectButton') === 'right' ? 2 : 0;
  if (e.button === select) return 'select';
  if (e.button === 2) return e.shiftKey && option(settings, 'shiftRightCursor') ? 'cursor' : 'menu';
  if (e.button === 0) return 'cursor';
  return 'none';
};

const MOD_LABEL = { SHIFT: 'Shift', CTRL: 'Ctrl', ALT: 'Alt' };
/** [[button, modifiers], …] that do this: plain ones first. */
export function gesturesFor(settings, action) {
  const b = bindingsOf(settings);
  const out = [];
  for (const modifier of MODIFIERS) for (const button of BUTTONS) if (b[bindingKey(button, modifier)] === action) out.push([button, modifier ? MOD_LABEL[modifier] : '']);
  return out;
}

/**
 * The status bar's hints, always what the table says: [{ keys: 'RIGHT' | 'Shift+RIGHT', button, modifier, role }].
 * One gesture for each role, the simplest one.
 */
export function mouseHints(settings) {
  const pick = (action) => { const g = gesturesFor(settings, action); return g.find(([b]) => b === 'RIGHT') && !g.some(([b, m]) => b === 'MIDDLE' && !m) ? g.find(([b]) => b === 'RIGHT') : g.find(([b, m]) => b === 'RIGHT' && !m) ?? g[0] ?? null; };
  const out = [{ role: 'select', button: option(settings, 'selectButton') === 'right' ? 'RIGHT' : 'LEFT', modifier: '', drag: false }];
  for (const role of ['orbit', 'pan', 'zoom']) {
    const g = pick(role);
    if (g) out.push({ role, button: g[0], modifier: g[1], drag: g[0] !== 'WHEEL' });
  }
  if (option(settings, 'selectButton') !== 'right') out.push({ role: 'menu', button: 'RIGHT', modifier: '', drag: false });
  return out;
}

/** Is a point inside a closed lasso? Even-odd, so a figure of eight leaves its middle out. */
export function insideLasso(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** How picked things join the selection: 'set', 'add', 'sub', 'and' (only what was selected already), 'xor' (each the other way round). Order is kept, the new ones last. */
export function combine(current, picked, how) {
  if (how === 'and') { const both = new Set(picked); return current.filter((x) => both.has(x)); }
  if (how === 'xor') { const [was, now] = [new Set(current), new Set(picked)]; return [...current.filter((x) => !now.has(x)), ...[...now].filter((x) => !was.has(x))]; }
  if (how === 'sub') { const gone = new Set(picked); return current.filter((x) => !gone.has(x)); }
  if (how === 'add') return [...new Set([...current, ...picked])];
  return [...picked];
}
