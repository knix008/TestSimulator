// The Image Editor's menus and keys. `ed` is the editor (see editors/image.js). Only what can be done now is listed.
import { activeTile, isChanged, isRunning } from '../core/imageops.js';
import { getOp } from '../core/ops.js';
import { askOp } from './askop.js';
import { nameOf, t } from './i18n.js';
import { slotNames } from './imageui.js';
import { tidy } from './nodemenus.js';

export function createImageMenus(ed) {
  const { app, state, op, can } = ed;
  const item = (id, { props = {}, label, mark, key, show = true, testid, ask = null, ...more } = {}) => {
    if (!show || !can(id)) return undefined;
    const o = getOp(`image.${id}`);
    return { icon: mark ?? o.icon, label: label ?? nameOf(o), shortcut: key ?? o.key, testid: testid ?? `image-menu-${id}`, onClick: () => (ask ? askOp(app, `image.${id}`, { width: 340, height: 300, ...ask, run: (p) => op(id, p) }) : op(id, props)), ...more };
  };
  const sub = (icon, label, testid, items) => { const list = tidy(items); return list.length ? { icon, label, testid, items: list } : undefined; };
  const flip = (key, plain, icon, label, testid) => ({ icon, label, checked: state[key] ?? plain, testid, onClick: () => { state[key] = !(state[key] ?? plain); ed.refresh(); } });

  const size = () => { const p = ed.picture(); const image = ed.image(); const tile = image?.tiles?.find((x) => x.number === activeTile(image)); return tile?.width ? [tile.width, tile.height] : [p?.width ?? 1024, p?.height ?? 1024]; };
  const freeTile = () => { const have = new Set(ed.image()?.tiles?.map((x) => x.number)); let n = 1001; while (have.has(n)) n++; return n; };
  const turns = () => [
    item('flip', { props: { use_flip_x: true }, label: t('Flip Horizontally', '좌우로 뒤집기'), mark: 'flip-x', testid: 'image-menu-flip-x' }), item('flip', { props: { use_flip_y: true }, label: t('Flip Vertically', '위아래로 뒤집기'), mark: 'flip-y', testid: 'image-menu-flip-y' }), null,
    item('rotate_orthogonal', { props: { degrees: '90' }, label: t('Rotate 90° Clockwise', '오른쪽으로 90° 돌리기'), testid: 'image-menu-turn-90' }), item('rotate_orthogonal', { props: { degrees: '270' }, label: t('Rotate 90° Counter-Clockwise', '왼쪽으로 90° 돌리기'), mark: 'turn-left', testid: 'image-menu-turn-270' }), item('rotate_orthogonal', { props: { degrees: '180' }, label: t('Rotate 180°', '180° 돌리기'), mark: 'turn-half', testid: 'image-menu-turn-180' }), null,
    item('resize', { label: t('Resize…', '크기 바꾸기…'), ask: { values: { size: size() }, height: 210 } }),
  ];
  const inverts = () => [
    item('invert', { props: { invert_r: true, invert_g: true, invert_b: true }, label: t('Invert Colors', '색 반전'), testid: 'image-menu-invert-rgb' }), null,
    ...[['r', t('Invert Red', '빨강 반전')], ['g', t('Invert Green', '초록 반전')], ['b', t('Invert Blue', '파랑 반전')], ['a', t('Invert Alpha', '알파 반전')]].map(([c, label]) => item('invert', { props: { [`invert_${c}`]: true }, label, mark: c === 'a' ? 'mask' : 'color', testid: `image-menu-invert-${c}` })),
  ];
  const tiles = () => {
    const image = ed.image();
    if (!image) return [];
    const [width, height] = [image.width, image.height];
    return [
      item('use_tiles', { show: !image.tiles && !isRunning(image), label: t('Use UDIM Tiles', 'UDIM 타일 쓰기') }),
      item('tile_add', { label: t('Add Tile…', '타일 추가…'), ask: { values: { number: freeTile(), width, height }, height: 430 } }), item('tile_fill', { label: t('Fill Tile…', '타일 채우기…'), ask: { values: { width: size()[0], height: size()[1] }, height: 330 } }), item('tile_remove'),
      image.tiles ? null : undefined, item('use_tiles', { show: Boolean(image.tiles), props: { on: false }, label: t('Keep Only the First Tile', '첫 타일만 남기기'), mark: 'close', testid: 'image-menu-no-tiles' }),
    ];
  };
  const saves = () => {
    const image = ed.image();
    return [
      item('save', { show: Boolean(image) && !isRunning(image) }), item('save_as'), item('save_sequence'), item('save_all_modified'), null,
      item('pack'), item('unpack'), null, item('reload'), item('replace', { show: Boolean(image) }),
    ];
  };
  const projects = () => [item('project_edit'), item('project_apply')];
  const slots = () => {
    if (state.source !== 'RENDER' || app.isRendering?.()) return [];
    const { active, results } = app.renderSlots;
    return [...slotNames(app.doc).map((label, i) => ({ icon: results[i] ? 'image' : 'slot', label, checked: i === active, testid: `image-slot-${i}`, onClick: () => app.showSlot(i) })), null, item('cycle_render_slot', { show: results.filter(Boolean).length > 1 }), item('add_render_slot'), item('remove_render_slot'), item('clear_render_slot')];
  };
  const region = () => (state.source === 'RENDER' ? [item('render_border', { label: t('Set the Render Region', '렌더 영역 정하기') }), item('clear_render_border')] : []);

  const imageMenu = () => {
    const image = ed.image();
    return tidy([
      item('new', { label: t('New…', '새로 만들기…'), key: 'Alt+N', ask: { values: { name: 'Untitled' }, height: 360 } }), item('open'), null,
      ...saves(), null,
      ...(image && !isRunning(image) ? [sub('turn-right', t('Transform', '변형'), 'image-menu-transform', turns()), sub('invert', t('Invert', '반전'), 'image-menu-invert', inverts())] : []),
      image ? sub('tiles', t('UDIM Tiles', 'UDIM 타일'), 'image-menu-tiles', tiles()) : undefined, item('match_movie_length'), null,
      sub('slot', t('Render Slots', '렌더 슬롯'), 'image-menu-slots', slots()), ...region(), item('read_viewlayers', { show: !image }), null,
      ...projects(), item('import_as_mesh_planes', { label: t('Images as Planes…', '이미지를 평면으로…'), show: can('import_as_mesh_planes') }),
      image && !isRunning(image) && can('import_as_mesh_planes') ? { icon: 'planes', label: t('This Image as a Plane…', '이 이미지를 평면으로…'), testid: 'image-menu-this-plane', onClick: () => askOp(app, 'image.import_as_mesh_planes', { width: 380, height: 520, run: (p) => op('import_as_mesh_planes', { ...p, images: [image.id] }) }) } : undefined, null,
      item('clipboard_copy'), item('clipboard_paste'),
      item('remove', { show: Boolean(image) }),
    ]);
  };
  const ratios = () => [8, 4, 2, 1, 0.5, 0.25, 0.125].map((ratio) => item('view_zoom_ratio', { props: { ratio }, label: `${ratio >= 1 ? ratio : 1}:${ratio >= 1 ? 1 : 1 / ratio}`, key: ratio === 1 ? 'Num 1' : ratio > 1 ? `Ctrl+Num ${ratio}` : `Num ${1 / ratio}`, testid: `image-zoom-${ratio}` }));
  const viewMenu = () => tidy([
    item('view_all'), item('view_all', { props: { fit_view: true }, label: t('Fit to the Editor', '화면에 맞추기'), key: 'Shift+Home', mark: 'backdrop', testid: 'image-menu-fit' }), item('view_selected'),
    sub('search', t('Zoom', '확대·축소'), 'image-menu-zoom', [item('view_zoom_in'), item('view_zoom_out'), item('view_zoom_border'), null, ...ratios()]), null,
    item('view_center_cursor', { key: 'Alt+Home' }), item('view_cursor_center'), null,
    item('sample'), item('sample_line'), item('curves_point_set', { props: { point: 'BLACK_POINT' }, label: t('Set the Black Point', '검은 점 정하기'), key: 'Ctrl+LMB', testid: 'image-menu-black' }), item('curves_point_set', { props: { point: 'WHITE_POINT' }, label: t('Set the White Point', '흰 점 정하기'), key: 'Shift+LMB', testid: 'image-menu-white' }), null,
    item('change_frame'), null,
    { icon: 'ed-properties', label: t('Sidebar', '사이드바'), shortcut: 'N', checked: !state.imageSideCollapsed, testid: 'image-menu-side', onClick: ed.toggleSide },
    state.cursor ? flip('showCursor', true, 'cursor', t('Show the Cursor', '커서 보이기'), 'image-menu-cursor') : undefined, ed.image()?.tiles ? flip('showTiles', true, 'tiles', t('Show Tile Numbers', '타일 번호 보이기'), 'image-menu-tile-names') : undefined,
  ]);
  const contextMenu = () => {
    const image = ed.image();
    if (!ed.picture()) return tidy([item('new', { label: t('New…', '새로 만들기…'), key: 'Alt+N', ask: { values: { name: 'Untitled' }, height: 360 } }), item('open'), item('clipboard_paste')]);
    if (!image) return tidy([item('save_as'), item('clipboard_copy'), null, ...region(), sub('slot', t('Render Slots', '렌더 슬롯'), 'image-context-slots', slots()), null, item('sample'), item('sample_line'), item('read_viewlayers'), null, item('view_all'), item('view_zoom_border')]);
    return tidy([
      item('clipboard_copy'), item('clipboard_paste'), null,
      isChanged(image) ? item('save') : undefined, item('save_as'), item('reload'), null,
      ...(isRunning(image) ? [item('match_movie_length'), item('save_sequence')] : [sub('turn-right', t('Transform', '변형'), 'image-context-transform', turns()), sub('invert', t('Invert', '반전'), 'image-context-invert', inverts())]),
      image.tiles ? sub('tiles', t('UDIM Tiles', 'UDIM 타일'), 'image-context-tiles', tiles()) : undefined, null,
      state.selection ? { icon: 'select-none', label: t('Clear Selection', '선택 지우기'), testid: 'image-context-deselect', onClick: () => { state.selection = null; ed.refresh(); } } : undefined, item('sample'), item('view_all'), item('view_zoom_border'),
    ]);
  };
  return { imageMenu, viewMenu, contextMenu, freeTile, size };
}

const C = 1; const A = 2; const S = 4; // Ctrl, Alt, Shift
const KEYS = [
  ['n', A, 'new'], ['o', A, 'open'], ['r', A, 'reload'], ['r', C, 'read_viewlayers'], ['s', A, 'save'], ['s', A + S, 'save_as'], ['j', 0, 'cycle_render_slot'], ['j', A, 'cycle_render_slot', { reverse: true }],
  ['home', 0, 'view_all'], ['home', S, 'view_all', { fit_view: true }], ['home', A, 'view_center_cursor'], ['c', S, 'view_cursor_center'], ['b', S, 'view_zoom_border'], ['b', C, 'render_border'], ['b', C + A, 'clear_render_border'], ['c', C, 'clipboard_copy'], ['v', C, 'clipboard_paste'],
];
const PAD = [
  ['NumpadDecimal', 0, 'view_selected'], ['NumpadAdd', 0, 'view_zoom_in'], ['NumpadSubtract', 0, 'view_zoom_out'], ['Numpad1', 0, 'view_zoom_ratio', { ratio: 1 }],
  ...[2, 4, 8].flatMap((n) => [[`Numpad${n}`, 0, 'view_zoom_ratio', { ratio: 1 / n }], [`Numpad${n}`, C, 'view_zoom_ratio', { ratio: n }], [`Numpad${n}`, S, 'view_zoom_ratio', { ratio: n }]]),
];
/** What a key does here: [operator, settings], or null. */
export function imageKey(e) {
  const mods = (e.ctrlKey || e.metaKey ? C : 0) + (e.altKey ? A : 0) + (e.shiftKey ? S : 0);
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1] ?? e.key;
  const hit = PAD.find(([k, m]) => k === e.code && m === mods) ?? KEYS.find(([k, m]) => k === letter.toLowerCase() && m === mods);
  return hit ? hit.slice(2) : null;
}
