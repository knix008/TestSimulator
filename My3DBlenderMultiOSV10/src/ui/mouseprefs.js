// Preferences › Mouse and Selection, Preferences › Navigation, and the mouse hints of the status bar. All three read the one
// table in core/mouse.js, so what they say is what the 3D view does.
import { BUTTONS, CONTROL_STYLES, MODIFIERS, MOUSE_PRESETS, actionsFor, applyControlStyle, applyMousePreset, controlStyle, bindingKey, bindingsOf, clickRole, dragAction, mouseHints, option, setBinding, setSelectButton, wheelAction } from '../core/mouse.js';
import { h, replace, svg } from './dom.js';
import { nameOf, t } from './i18n.js';
import { numField, row, select, toggle } from './widgets.js';

const buttonName = (b) => ({ LEFT: t('Left', '왼쪽'), MIDDLE: t('Middle', '가운데'), RIGHT: t('Right', '오른쪽'), WHEEL: t('Wheel', '휠') }[b]);
const modifierName = (m) => ({ '': t('Alone', '그냥'), SHIFT: 'Shift', CTRL: 'Ctrl', ALT: 'Alt' }[m]);
const clickName = (role) => ({ select: t('Select', '선택'), menu: t('Menu', '메뉴'), cursor: t('Place the 3D cursor', '3D 커서 놓기'), none: t('Nothing', '없음') }[role]);

const PARTS = {
  LEFT: 'M12 1.5C7 1.5 3.5 5 3.5 10v3.5H12z',
  RIGHT: 'M12 1.5c5 0 8.5 3.5 8.5 8.5v3.5H12z',
  MIDDLE: 'M10 5.5a2 2 0 0 1 4 0v4a2 2 0 0 1-4 0z',
  WHEEL: 'M10 5.5a2 2 0 0 1 4 0v4a2 2 0 0 1-4 0z',
};
/** A drawing of a mouse with one button filled. */
export function mouseGlyph(button, size = 16) {
  const lit = button && PARTS[button] ? `<path class="lit" d="${PARTS[button]}"/>` : '';
  const arrows = button === 'WHEEL' ? '<path class="line" d="M9.5 3.2L12 .8l2.5 2.4M9.5 12L12 14.4 14.5 12"/>' : '';
  return svg(`<svg class="mouse-glyph" width="${size}" height="${Math.round(size * 1.34)}" viewBox="0 0 24 32" aria-hidden="true"><path class="body" d="M12 1.5C7 1.5 3.5 5 3.5 10v12c0 5 3.5 8.5 8.5 8.5s8.5-3.5 8.5-8.5V10c0-5-3.5-8.5-8.5-8.5z"/>${lit}<path class="line" d="M3.5 13.5h17M12 1.5v4M12 11.5v2"/>${lit && button !== 'LEFT' && button !== 'RIGHT' ? '' : '<rect class="wheel" x="10.4" y="5" width="3.2" height="6" rx="1.6"/>'}${arrows}</svg>`);
}

/** The status bar's mouse hints; pressing them opens the page that changes them. */
export function statusMouseHints(settings, onOpen) {
  const role = { select: t('Select', '선택'), orbit: t('Orbit', '회전'), pan: t('Pan', '이동'), zoom: t('Zoom', '확대'), menu: t('Menu', '메뉴') };
  return h('button', { type: 'button', className: 'mouse-hints', title: t('Change what the mouse does', '마우스 동작 바꾸기'), dataset: { testid: 'mouse-hints' }, onClick: onOpen },
    mouseHints(settings).map((x) => h('span', { className: 'key-hint', dataset: { role: x.role, gesture: [x.modifier, x.button].filter(Boolean).join('+') }, title: `${x.modifier ? `${x.modifier} + ` : ''}${buttonName(x.button)}${x.drag ? ` ${t('drag', '끌기')}` : ''}: ${role[x.role]}` },
      x.modifier ? h('kbd', null, x.modifier) : null, mouseGlyph(x.button, 10), role[x.role])));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const styleTexts = () => ({
  direct: [t('Drag Directly', '직접 끌기'), t('As in MyCAD and MySketchBook (default)', 'MyCAD·MySketchBook 방식 (기본)'), [
    [t('Turn the view', '보기 회전'), t('Left drag on empty space, right or middle drag', '빈 곳을 왼쪽으로 끌기, 오른쪽·가운데 끌기')],
    [t('Move the view', '보기 이동'), t('Ctrl + left drag on empty space, Shift + right or middle drag', 'Ctrl + 빈 곳을 왼쪽으로 끌기, Shift + 오른쪽·가운데 끌기')],
    [t('Objects', '물체'), t('Drag to move, Ctrl + drag to turn', '끌면 이동, Ctrl + 끌면 회전')],
    [t('Turns round', '회전 중심'), t('The selection', '선택한 것')],
  ]],
  blender: [t('Blender', 'Blender'), t('As Blender does it with its own settings', 'Blender 기본 설정과 같은 방식'), [
    [t('Turn the view', '보기 회전'), t('Middle drag, Alt on the way holds to an axis', '가운데 끌기, 도중에 Alt를 누르면 축에 맞춤')],
    [t('Move the view', '보기 이동'), t('Shift + middle drag', 'Shift + 가운데 끌기')],
    [t('Objects', '물체'), t('G moves, R turns, S sizes; a left drag draws a selection box', 'G 이동, R 회전, S 크기. 왼쪽 끌기는 상자 선택')],
    [t('Turns round', '회전 중심'), t('Middle of the view', '화면 가운데')],
  ]],
});
/** Pages open together tell each other: `changed.pages` build again when a whole style was chosen, `changed.styles` show which one it is now. */
const together = (changed) => { changed.pages ??= []; changed.styles ??= []; return changed; };
const restyle = (changed) => { changed(); for (const paint of changed.styles) paint(); };
/** Preferences › Control Style: the choice between the two whole ways of working. */
export function stylePage(settings, changed) {
  together(changed);
  const cards = h('div', { className: 'style-cards', dataset: { testid: 'control-styles' } });
  const paint = () => {
    const now = controlStyle(settings);
    const texts = styleTexts();
    replace(cards, Object.keys(CONTROL_STYLES).map((id) => {
      const [title, about, lines] = texts[id];
      return h('button', { type: 'button', className: `style-card${now === id ? ' on' : ''}`, ariaPressed: String(now === id), dataset: { testid: `control-style-${id}` }, onClick: () => { applyControlStyle(settings, id); changed(); for (const build of [...changed.pages, paint]) build(); } },
        h('span', { className: 'style-head' }, h('i', { className: 'style-dot' }), h('strong', null, title), h('span', { className: 'style-about' }, about)),
        h('span', { className: 'style-lines' }, lines.flatMap(([what, how]) => [h('b', null, what), h('span', null, how)])));
    }));
    note.textContent = now === 'custom' ? t('Some options were changed by hand. Press a style to go back to it.', '일부 항목을 직접 바꾼 상태입니다. 방식을 누르면 그 방식으로 돌아갑니다.') : t('One choice sets turning the view and moving objects together. Single options are on the Mouse and Selection and Navigation pages.', '한 번 고르면 보기 회전과 물체 이동 방식이 함께 바뀝니다. 항목별로는 마우스와 선택, 화면 조작 쪽에서 바꿉니다.');
  };
  const note = h('p', { className: 'mouse-tip', dataset: { testid: 'control-style-note' } });
  paint();
  changed.styles.push(paint);
  return h('div', { className: 'mouse-page' }, h('h4', { className: 'pref-heading' }, t('Turning the View and Moving Objects', '보기 회전과 물체 이동')), cards, note);
}

/** Preferences › Mouse and Selection. `changed` saves and applies. */
export function mousePage(settings, changed) {
  const page = h('div', { className: 'mouse-page', dataset: { testid: 'mouse-page' } });
  together(changed);
  const apply = () => { restyle(changed); build(); };
  const set = (key) => (v) => { settings[key] = v; restyle(changed); };
  const number = (label, key, min, max, step, suffix) => row(label, numField({ value: option(settings, key), int: true, min, max, step, suffix, testid: `pref-${key}`, onChange: set(key) }));
  const check = (label, key) => toggle({ value: option(settings, key), label, testid: `pref-${key}`, onChange: set(key) });

  // The pad: what a press, drag or turn would do, shown on the spot.
  const said = h('strong', { dataset: { testid: 'mouse-try-result' } }, t('Try it here', '여기서 눌러 보세요'));
  const detail = h('span', { className: 'mouse-try-detail' }, t('Press, drag or turn the wheel', '누르기, 끌기, 휠 돌리기'));
  const glyph = h('span', { className: 'mouse-try-glyph' }, mouseGlyph(null, 44));
  const pad = h('div', { className: 'mouse-try', tabIndex: -1, dataset: { testid: 'mouse-try' } }, glyph, said, detail);
  let press = null;
  const show = (button, e, text, how) => {
    replace(glyph, mouseGlyph(button, 44));
    said.textContent = text;
    const mods = [e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt'].filter(Boolean);
    detail.textContent = [...mods, buttonName(button)].join(' + ') + (how ? ` ${how}` : '');
    for (const cell of page.querySelectorAll('.mouse-cell.lit')) cell.classList.remove('lit');
    const mod = e.altKey ? 'ALT' : e.ctrlKey ? 'CTRL' : e.shiftKey ? 'SHIFT' : '';
    if (how !== t('click', '클릭')) page.querySelector(`[data-cell="${bindingKey(button, mod)}"]`)?.classList.add('lit');
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    press = { x: e.clientX, y: e.clientY, button: ['LEFT', 'MIDDLE', 'RIGHT'][e.button], role: clickRole(settings, e), action: dragAction(settings, e), moved: false };
    if (press.button) show(press.button, e, clickName(press.role), t('click', '클릭'));
  });
  pad.addEventListener('pointermove', (e) => {
    if (!press?.button || press.moved || Math.hypot(e.clientX - press.x, e.clientY - press.y) < option(settings, 'dragThreshold')) return;
    press.moved = true;
    show(press.button, e, nameOf(actionsFor(press.button)[press.action]), t('drag', '끌기'));
  });
  for (const type of ['pointerup', 'pointercancel']) pad.addEventListener(type, () => { press = null; });
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  pad.addEventListener('wheel', (e) => { e.preventDefault(); show('WHEEL', e, nameOf(actionsFor('WHEEL')[wheelAction(settings, e)]), ''); }, { passive: false });

  const build = () => {
    const bindings = bindingsOf(settings);
    const presetNow = settings.mousePreset ?? 'standard';
    const card = (id, title, tip) => h('button', { type: 'button', className: `mouse-card${presetNow === id ? ' on' : ''}`, title: tip, dataset: { testid: `mouse-preset-${id}` }, onClick: () => { applyMousePreset(settings, id); apply(); } }, title);
    const now = MOUSE_PRESETS[presetNow];
    const tip = now ? t(now.tipEn, now.tipKo) : t('Your own table. Choose a preset to go back to it.', '직접 정한 표입니다. 프리셋을 고르면 그 방식으로 돌아갑니다.');
    const cell = (b, m) => {
      const value = bindings[bindingKey(b, m)];
      const plain = presetNow === 'custom' || same(value, now?.bindings[bindingKey(b, m)]);
      const list = select({ value, options: Object.entries(actionsFor(b)).map(([id, a]) => [id, nameOf(a)]), testid: `bind-${bindingKey(b, m)}`, onChange: (v) => { setBinding(settings, b, m, v); apply(); } });
      return h('td', { className: `mouse-cell${value === 'none' ? ' off' : ''}${plain ? '' : ' own'}`, dataset: { cell: bindingKey(b, m) } }, list);
    };
    const table = h('table', { className: 'mouse-table', dataset: { testid: 'mouse-table' } },
      h('thead', null, h('tr', null, h('th', null, t('Drag', '끌기')), MODIFIERS.map((m) => h('th', null, modifierName(m))))),
      h('tbody', null, BUTTONS.map((b) => h('tr', null, h('th', null, h('span', { className: 'mouse-row' }, mouseGlyph(b, 13), buttonName(b))), MODIFIERS.map((m) => cell(b, m))))));
    replace(page,
      h('div', { className: 'mouse-cards', dataset: { testid: 'mouse-presets' } }, Object.entries(MOUSE_PRESETS).map(([id, p]) => card(id, nameOf(p), t(p.tipEn, p.tipKo))), card('custom', t('Custom', '직접 설정'), t('Keep this table and change it', '지금 표에서 시작해 바꾸기'))),
      h('p', { className: 'mouse-tip', dataset: { testid: 'mouse-tip' } }, tip),
      h('div', { className: 'mouse-main' }, table, pad),
      h('h4', { className: 'pref-heading' }, t('Selecting', '선택')),
      h('div', { className: 'pref-grid' },
        row(t('Select With', '선택 버튼'), select({ value: option(settings, 'selectButton'), options: [['left', t('Left click', '왼쪽 클릭')], ['right', t('Right click', '오른쪽 클릭')]], testid: 'pref-selectButton', onChange: (v) => { setSelectButton(settings, v); apply(); } })),
        row(t('Drag Selects With', '끌기 선택 모양'), select({ value: option(settings, 'selectShape'), options: selectShapes(), testid: 'pref-selectShape', onChange: set('selectShape') })),
        row(t('Left Drag on Empty Space', '빈 곳을 왼쪽으로 끌면'), select({ value: option(settings, 'emptyDrag'), options: [['object', t('Turn the view (Object Mode)', '보기 회전 (오브젝트 모드)')], ['all', t('Turn the view (Edit and Pose Mode too)', '보기 회전 (편집·포즈 모드도)')], ['select', t('Select', '선택')]], testid: 'pref-emptyDrag', onChange: set('emptyDrag') })),
        row(t('Left Drag on an Object', '물체를 왼쪽으로 끌면'), select({ value: option(settings, 'objectDrag'), options: [['move', t('Move it (Shift: over the ground, Ctrl: turn)', '이동 (Shift: 바닥을 따라, Ctrl: 회전)')], ['select', t('Box select', '상자 선택')]], testid: 'pref-objectDrag', onChange: set('objectDrag') })),
        row(t('Handles on the Selection', '선택한 물체의 손잡이'), select({ value: option(settings, 'objectGizmo'), options: [['none', t('None', '없음')], ['move', t('Move', '이동')], ['rotate', t('Rotate', '회전')], ['both', t('Move and rotate', '이동과 회전')]], testid: 'pref-objectGizmo', onChange: set('objectGizmo') })),
        check(t('Move, Rotate, Scale tools: drag anywhere', '이동·회전·크기 도구: 아무 데나 끌어서 쓰기'), 'toolDrag'),
        number(t('Pick Distance', '선택 허용 거리'), 'selectRadius', 4, 40, 1, ' px'),
        number(t('Drag Starts After', '끌기로 보는 거리'), 'dragThreshold', 1, 20, 1, ' px'),
        check(t('Clicking empty space deselects', '빈 곳을 클릭하면 선택 해제'), 'clickEmptyDeselects'),
        check(t('Click again: select the one behind', '같은 곳을 다시 클릭하면 뒤의 것 선택'), 'cycleOverlaps'),
        check(t('Double click: edit the object', '두 번 클릭하면 편집 모드'), 'doubleClickEdit'),
        check(t('Shift + right click: 3D cursor', 'Shift + 오른쪽 클릭: 3D 커서'), 'shiftRightCursor')));
  };
  build();
  changed.pages.push(build);
  return page;
}

export const selectShapes = () => [['box', t('Box', '상자')], ['lasso', t('Lasso', '올가미')], ['circle', t('Circle', '원')]];

/** Preferences › Navigation. */
export function navigationPage(settings, changed) {
  const page = h('div', { className: 'mouse-page', dataset: { testid: 'navigation-page' } });
  together(changed);
  const set = (key) => (v) => { settings[key] = v; restyle(changed); };
  const speed = (label, key) => row(label, numField({ value: option(settings, key), int: true, min: 10, max: 400, step: 10, suffix: '%', testid: `pref-${key}`, onChange: set(key) }));
  const check = (label, key) => toggle({ value: option(settings, key), label, testid: `pref-${key}`, onChange: set(key) });
  const choose = (label, key, options) => row(label, select({ value: option(settings, key), options, testid: `pref-${key}`, onChange: set(key) }));
  const build = () => replace(page,
    h('h4', { className: 'pref-heading' }, t('Orbit', '회전')),
    h('div', { className: 'pref-grid' },
      choose(t('Style', '방식'), 'orbitStyle', [['turntable', t('Turntable (level)', '턴테이블 (수평 유지)')], ['trackball', t('Trackball (free)', '트랙볼 (자유 회전)')]]),
      choose(t('Turn Around', '회전 중심'), 'orbitAround', [['selection', t('The selection', '선택한 것')], ['view', t('Middle of the view', '화면 가운데')], ['pointer', t('What is under the pointer', '포인터 아래')]]),
      check(t('Flat along an axis, perspective when turned away', '축 시점은 직교, 돌리면 원근으로'), 'autoPersp'),
      check(t('Reverse left and right', '좌우 방향 반대로'), 'invertOrbitX'),
      check(t('Reverse up and down', '위아래 방향 반대로'), 'invertOrbitY'),
      check(t('Keep going past the edge (desktop)', '가장자리를 넘어 계속 끌기 (데스크톱)'), 'wrapPointer')),
    h('h4', { className: 'pref-heading' }, t('Zoom', '확대·축소')),
    h('div', { className: 'pref-grid' },
      choose(t('Drag Direction', '끄는 방향'), 'zoomAxis', [['vertical', t('Up and down', '위아래')], ['horizontal', t('Left and right', '좌우')]]),
      check(t('Reverse the zoom direction', '확대·축소 방향 반대로'), 'invertZoom'),
      check(t('Zoom to the pointer', '포인터 위치로 확대'), 'zoomToPointer')),
    h('h4', { className: 'pref-heading' }, t('Speed', '속도')),
    h('div', { className: 'pref-grid' },
      speed(t('Orbit', '회전'), 'orbitSpeed'),
      speed(t('Pan', '이동'), 'panSpeed'),
      speed(t('Zoom', '확대·축소'), 'zoomSpeed'),
      row(t('View Change', '시점 전환 시간'), numField({ value: option(settings, 'smoothView'), int: true, min: 0, max: 1000, step: 50, suffix: ' ms', testid: 'pref-smoothView', onChange: set('smoothView') }))),
    h('p', { className: 'mouse-tip' }, t('These hold for the 3D view. The node, UV, curve and strip editors follow the same buttons for moving and zooming.', '3D 뷰에 적용됩니다. 노드·UV·커브·스트립 편집기도 같은 버튼으로 이동하고 확대합니다.')));
  build();
  changed.pages.push(build);
  return page;
}
