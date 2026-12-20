// Menus, pie menus and panels called by name; tools picked by name, number or a letter; brush size and strength set with the mouse; values dragged.
import { activeBrush, setBrushValue, modeOfDoc } from '../core/brushes.js';
import { contextValue } from '../core/contextops.js';
import { activeObject } from '../core/doc.js';
import { getOp, register } from '../core/ops.js';
import { bool, given } from '../core/opprops.js';
import { pyCall } from '../core/windowops.js';
import { FALLOFFS } from '../core/xform.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu, closeMenus } from './menus.js';
import { hairBrush } from './physicsui.js';
import { findMenu, searchDialog } from './searchui.js';
import { fileMenuItems, loadProjectText, recentFiles } from './uiops.js';
import { selectShapes } from './mouseprefs.js';

/** Where the entries of a pie lie, in the order Blender fills it: left, right, below, above, then the corners. */
const PLACES = [[-1, 0], [1, 0], [0, 1], [0, -1], [-0.72, -0.72], [0.72, -0.72], [-0.72, 0.72], [0.72, 0.72]];
let shown = null;
export const closePie = () => { shown?.(); shown = null; };
/** A pie menu at the pointer: pick by a click, by pointing and letting go, or by a number. Items: { label, icon, checked, onClick } or null for an empty place. */
export function openPie(app, title, items) {
  closePie(); closeMenus();
  const { doc } = app.pointer;
  const win = doc.defaultView;
  const list = items.slice(0, 8);
  const layer = h('div', { className: 'round-menu', dataset: { testid: 'round-menu' } });
  const [W, H] = [win.innerWidth, win.innerHeight];
  const [rx, ry] = [118, 84];
  const x = Math.max(rx + 90, Math.min(W - rx - 90, app.pointer.x));
  const y = Math.max(ry + 24, Math.min(H - ry - 24, app.pointer.y));
  const rows = list.map((item, i) => item && h('button', { type: 'button', className: `round-item${item.checked ? ' on' : ''}`, disabled: item.disabled ?? false, dataset: { testid: `round-${i + 1}` }, style: { left: `${x + PLACES[i][0] * rx}px`, top: `${y + PLACES[i][1] * ry}px` }, onClick: () => use(i) }, icon(item.icon ?? 'tool', 15), h('span', null, item.label), h('small', null, String(i + 1))));
  layer.append(h('span', { className: 'round-center', style: { left: `${x}px`, top: `${y}px` } }, title), ...rows.filter(Boolean));
  doc.querySelector('.app').append(layer);
  let at = -1;
  const use = (i) => { const item = list[i]; if (!item || item.disabled) return; closePie(); item.onClick?.(); };
  const pointed = (e) => {
    const [dx, dy] = [e.clientX - x, e.clientY - y];
    if (Math.hypot(dx, dy) < 18) return -1;
    let best = -1; let most = 0.35;
    list.forEach((item, i) => { if (!item) return; const [a, b] = PLACES[i]; const k = (dx * a + dy * b) / (Math.hypot(dx, dy) * Math.hypot(a, b)); if (k > most) { most = k; best = i; } });
    return best;
  };
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  const opened = performance.now();
  const on = [
    ['pointermove', (e) => { at = pointed(e); rows.forEach((r, i) => r?.classList.toggle('at', i === at)); }],
    ['pointerdown', (e) => { stop(e); if (e.button === 2) { closePie(); return; } at = e.target.closest?.('.round-item') ? rows.indexOf(e.target.closest('.round-item')) : pointed(e); if (at >= 0) use(at); else closePie(); }],
    ['contextmenu', stop],
    ['keydown', (e) => { if (e.repeat) { stop(e); return; } stop(e); if (/^[1-8]$/.test(e.key)) use(Number(e.key) - 1); else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) closePie(); }],
    // The key that called it, let go while pointing at something, picks that.
    ['keyup', () => { if (at >= 0 && performance.now() - opened > 250) use(at); }],
    ['blur', () => closePie()],
  ];
  for (const [k, f] of on) win.addEventListener(k, f, true);
  shown = () => { for (const [k, f] of on) win.removeEventListener(k, f, true); layer.remove(); };
  return true;
}

export function connectCalls(app) {
  const { ctx } = app;
  const s = app.screens;
  ctx.chooseEnum = ({ path, options, value, pie }) => {
    const items = options.map((x) => ({ label: enumName(x), icon: x === value ? 'check' : 'right', checked: x === value, testid: `enum-${x}`, onClick: () => app.op('wm.context_set_enum', { data_path: path, value: x }) }));
    if (pie && items.length <= 8) return openPie(app, enumName(path.split('.').at(-1)), items);
    openMenu([{ heading: path }, ...items], app.pointer.x, app.pointer.y);
    return true;
  };
  ctx.dragValues = (list, p) => {
    const start = list.map((v) => v.value);
    const x0 = app.pointer.x;
    const show = (d) => app.status(p.header_text ? p.header_text.replace(/%(?:\.\d+)?f/, (Number(list[0].value)).toFixed(3)) : `${(d * p.input_scale).toFixed(3)}`);
    followMouse(app, {
      move: (e) => { const d = (p.invert ? -1 : 1) * (e.clientX - x0); list.forEach((v, i) => v.set(Math.min(v.max ?? Infinity, Math.max(v.min ?? -Infinity, start[i] + d * p.input_scale)))); app.touch(); show(d); },
      end: () => { app.status(''); app.commit(getOp('wm.context_modal_mouse').en); },
      cancel: () => { list.forEach((v, i) => v.set(start[i])); app.touch(); app.status(''); },
    });
    return true;
  };

  // ─────────────── pies by name
  const view = () => { const held = s.holderOf(s.active); return (held?.type === 'view3d' ? held : s.mounted.find((m) => m.type === 'view3d'))?.instance ?? null; };
  app.activeView = view;
  const opIt = (id, props = {}, more = {}) => { const op = getOp(id); return op && { label: nameOf(op), icon: op.icon, disabled: !app.canRun(id), onClick: () => app.op(id, props), ...more }; };
  const glide = (yaw, pitch) => () => { const v = view(); if (!v) return; v.api.state.persp = false; v.api.state.camView = false; v.api.glideView(yaw, pitch); app.invalidate(); };
  const setState = (key, value) => () => { const v = view(); if (v) { v.api.state[key] = value; app.invalidate(); v.api.draw?.(); } };
  const PIES = {
    view_pie: () => [t('View', '보기'), [
      { label: t('Left', '왼쪽'), icon: 'left', onClick: glide(-90, 0) }, { label: t('Right', '오른쪽'), icon: 'right', onClick: glide(90, 0) }, { label: t('Bottom', '아래'), icon: 'down', onClick: glide(0, -89.99) }, { label: t('Top', '위'), icon: 'up', onClick: glide(0, 89.99) },
      { label: t('Back', '뒤'), icon: 'undo', onClick: glide(180, 0) }, { label: t('View Selected', '선택 맞춤'), icon: 'tool-select', onClick: () => view()?.api.frameSelected() }, { label: t('Front', '앞'), icon: 'eye', onClick: glide(0, 0) }, { label: t('Camera', '카메라'), icon: 'camera', onClick: () => setState('camView', !view()?.api.state.camView)() }]],
    shading_pie: () => [t('Shading', '셰이딩'), [['WIRE', 'wire'], ['SOLID', 'solid'], ['MATERIAL', 'shaded'], ['RENDERED', 'rendered']].map(([id, name]) => ({ label: enumName(id === 'WIRE' ? 'WIREFRAME' : id), icon: name, checked: view()?.api.state.shading === id, onClick: setState('shading', id) })).concat({ label: t('X-Ray', '엑스레이'), icon: 'xray', checked: view()?.api.state.xray, onClick: () => setState('xray', !view()?.api.state.xray)() })],
    pivot_pie: () => [t('Pivot Point', '피벗'), [['BOUNDS', 'mod-mirror'], ['CURSOR', 'tool-cursor'], ['INDIVIDUAL', 'ungroup'], ['MEDIAN', 'center'], ['ACTIVE', 'object']].filter(([id]) => app.pivotModes().includes(id)).map(([id, name]) => ({ label: enumName(id), icon: name === 'center' ? 'pivot' : name, checked: app.pivotMode === id, onClick: () => { app.pivotMode = id; app.invalidate(); for (const v of app.editorsOf('view3d')) v.syncHeader?.(); } }))],
    orientations_pie: () => [t('Orientation', '방향 기준'), ['GLOBAL', 'LOCAL', 'NORMAL', 'GIMBAL', 'VIEW', 'CURSOR', 'PARENT'].map((id) => ({ label: enumName(id), icon: { GLOBAL: 'world', LOCAL: 'object', NORMAL: 'mesh-normal', GIMBAL: 'tool-rotate', VIEW: 'eye', CURSOR: 'tool-cursor', PARENT: 'parent' }[id], checked: (app.doc.orientation ?? 'GLOBAL') === id, onClick: () => { app.doc.orientation = id; app.commitSelection(); for (const v of app.editorsOf('view3d')) v.syncHeader?.(); } }))],
    snap_pie: () => [t('Snap', '스냅'), ['view3d.snap_selected_to_grid', 'view3d.snap_cursor_to_grid', 'view3d.snap_cursor_to_selected', 'view3d.snap_selected_to_cursor', 'view3d.snap_selected_to_active', 'view3d.snap_cursor_to_center', 'view3d.snap_cursor_to_active', 'view3d.toggle_snap'].filter((id) => getOp(id)).map((id) => opIt(id))],
    proportional_editing_falloff_pie: () => [t('Falloff', '감쇠'), FALLOFFS.map((id) => ({ label: enumName(id), icon: 'proportional', checked: app.doc.proportional?.falloff === id, onClick: () => { app.doc.proportional.falloff = id; app.commitSelection(); } }))],
    object_mode_pie: () => [t('Mode', '모드'), ['OBJECT', 'EDIT', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'POSE', 'PARTICLE_EDIT'].filter((m) => m === 'OBJECT' || allowed(m)).map((m) => ({ label: enumName(m), icon: { OBJECT: 'object', EDIT: 'mesh', POSE: 'armature', PARTICLE_EDIT: 'particles' }[m] ?? 'tool-brush', checked: app.doc.mode === m, onClick: () => app.op('object.mode_set', { mode: m }) }))],
  };
  const allowed = (m) => { const type = activeObject(app.doc)?.type; return type === 'MESH' ? m !== 'POSE' : type === 'ARMATURE' ? ['EDIT', 'POSE'].includes(m) : type ? m === 'EDIT' : false; };
  app.pivotModes = () => { const select = document.querySelector('[data-testid="pivot"]'); return select ? [...select.options].map((o) => o.value) : ['MEDIAN', 'CURSOR', 'INDIVIDUAL', 'ACTIVE', 'BOUNDS']; };
  app.callPie = (name) => { const key = Object.keys(PIES).find((k) => name.toLowerCase().endsWith(k)); if (!key) return false; const [title, items] = PIES[key](); return openPie(app, title, items.filter(Boolean)); };

  // ─────────────── menus by name
  const press = (el, key, more = {}) => el?.onKey?.({ key, code: `Key${key.toUpperCase()}`, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, clientX: app.pointer.x, clientY: app.pointer.y, target: document.body, preventDefault() {}, stopPropagation() {}, ...more });
  app.callMenu = (name) => {
    const { x, y } = app.pointer;
    if (/_file_open_recent$/.test(name)) { openMenu([{ heading: t('Recent Files', '최근 파일') }, ...recentFiles().map((p) => ({ label: p, icon: 'ed-view3d', onClick: () => loadProjectText(app, p) })), ...app.fileRows.recent(), ...(recentFiles().length ? [] : [{ label: t('(none)', '(없음)'), icon: 'clock', disabled: true }])], x, y); return true; }
    if (/^TOPBAR_MT_file$/.test(name)) { openMenu(fileMenuItems(app), x, y); return true; }
    if (/workspace_(menu|add)$/i.test(name)) { openMenu(/add$/i.test(name) ? s.addItems() : s.workspaceItems(s.workspace), x, y); return true; }
    if (/window_context|region/i.test(name)) { openMenu(s.areaMenu(s.active), x, y); return true; }
    if (/VIEW3D_MT_add$/.test(name) || /^VIEW3D_MT_\w*add$/.test(name)) return Boolean(press(view(), 'a', { shiftKey: true }));
    if (/context_menu$/.test(name)) {
      const held = s.holderOf(s.active);
      if (held?.type === 'view3d') return Boolean(press(held.instance, 'w'));
      const el = app.pointer.el?.isConnected ? app.pointer.el : held?.root;
      return Boolean(el) && !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    }
    const title = findMenu(app, name);
    if (!title) return false;
    openMenu(typeof title._menu.items === 'function' ? title._menu.items() : title._menu.items, x, y);
    return true;
  };
  /** Shows a panel where it lives: its tab or side panel is opened and it is unfolded. */
  app.callPanel = (name) => {
    if (/_PT_name$/.test(name)) return renameActive(app);
    const key = name.replace(/^[A-Z0-9]+_PT_/i, '').toLowerCase().replace(/_/g, '-');
    const find = () => [...document.querySelectorAll('.panel[data-panel]')].find((p) => p.dataset.panel.toLowerCase() === key || p.dataset.panel.toLowerCase().endsWith(`-${key}`) || p.querySelector('.panel-title')?.textContent.toLowerCase().replace(/\s+/g, '-') === key);
    let el = find();
    const v = view();
    if (!el && v && !v.api.state.sidebar) { v.api.state.sidebar = true; v.update(); el = find(); if (!el) v.api.state.sidebar = false; }
    if (!el) return false;
    if (el.classList.contains('closed')) el.querySelector('.panel-head').click();
    el.scrollIntoView({ block: 'nearest' });
    el.classList.add('called');
    setTimeout(() => el.classList.remove('called'), 900);
    return true;
  };

  // ─────────────── tools
  const buttons = () => { const root = s.holderOf(s.active)?.type === 'view3d' ? s.holderOf(s.active).root : s.mounted.find((m) => m.type === 'view3d')?.root; return [...(root?.querySelectorAll('.toolbar-t .tool-btn') ?? [])]; };
  const idOf = (b) => b.dataset.testid.replace(/^tool-/, '');
  const ALIAS = { select_box: 'select', select_circle: 'select', select_lasso: 'select', extrude_region: 'extrude', inset_faces: 'inset', loop_cut: 'loopcut', shrink_fatten: 'shrink' };
  app.pickTool = (name, cycle = false) => {
    const id = name.replace(/^builtin(_brush)?\./, '').replace(/ /g, '_');
    const low = id.toLowerCase();
    const shape = { select_box: 'box', select_circle: 'circle', select_lasso: 'lasso' }[low];
    const list = buttons();
    const i = list.findIndex((b) => [low, ALIAS[low], `brush-${low}`, `hair-${low}`].includes(idOf(b).toLowerCase()) || b.title.toLowerCase() === low.replace(/_/g, ' '));
    if (i < 0) return false;
    if (shape) { app.settings.selectShape = shape; app.saveSettings(); }
    const tool = view()?.api.tool;
    if (idOf(list[i]) === 'select' && tool) { if (cycle && tool.name === 'select') { const shapes = selectShapes().map(([x]) => x); app.settings.selectShape = shapes[(shapes.indexOf(app.settings.selectShape ?? 'box') + 1) % shapes.length]; app.saveSettings(); } tool.name = 'select'; app.invalidate(); return true; }
    list[i].click();
    return true;
  };
  const LETTERS = { select: 'W', cursor: 'Space', move: 'G', rotate: 'R', scale: 'S', transform: 'T', annotate: 'D', measure: 'M', extrude: 'E', inset: 'I', bevel: 'B', loopcut: 'L', knife: 'K', bisect: 'X', spin: 'P' };
  const letters = () => { const used = new Set(); return buttons().map((b, i) => { const want = LETTERS[idOf(b)] ?? (i < 9 ? String(i + 1) : ''); const key = used.has(want) ? '' : want; used.add(key); return [b, key]; }); };
  /** Waits for the letter of a tool; anything else ends it. */
  const listen = (list, over) => {
    const win = app.pointer.doc.defaultView;
    const end = () => { win.removeEventListener('keydown', key, true); win.removeEventListener('pointerdown', down, true); over?.(); };
    const key = (e) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) || e.repeat) return;
      end();
      const hit = list.find(([, k]) => k && k.toUpperCase() === (e.key === ' ' ? 'SPACE' : e.key.toUpperCase()));
      if (e.key !== 'Escape' && !hit) return;
      e.preventDefault(); e.stopPropagation();
      closeMenus();
      hit?.[0].click();
    };
    const down = () => setTimeout(end);
    win.addEventListener('keydown', key, true);
    win.addEventListener('pointerdown', down, true);
  };
  app.toolbarMenu = () => {
    const list = letters();
    if (!list.length) return false;
    openMenu([{ heading: t('Tools', '도구') }, ...list.map(([b, key]) => ({ label: b.title, mark: b.querySelector('svg')?.cloneNode(true), shortcut: key, checked: false, testid: `pick-${b.dataset.testid}`, onClick: () => b.click() }))], app.pointer.x, app.pointer.y);
    listen(list);
    return true;
  };
  app.toolbarPrompt = () => {
    const list = letters().filter(([, k]) => k);
    if (!list.length) return false;
    app.say(list.map(([b, k]) => `${k} ${b.title}`).join('   '));
    listen(list, () => app.status(''));
    return true;
  };

  // ─────────────── one value with the mouse, in a circle
  app.radial = ({ get, set, name, min = 0, max = Infinity, perPixel = null }) => {
    const { doc, x, y } = app.pointer;
    const was = get();
    const start = perPixel ? Math.max(8, was / perPixel) : 100 * (max === 1 ? was : 0.6);
    const c = [x - start, y];
    const ring = h('div', { className: 'ring-control', dataset: { testid: 'ring-control' } }, h('i'), h('b'));
    doc.querySelector('.app').append(ring);
    let typed = '';
    let value = was;
    const draw = (r) => { Object.assign(ring.style, { left: `${c[0]}px`, top: `${c[1]}px` }); Object.assign(ring.firstChild.style, { width: `${r * 2}px`, height: `${r * 2}px` }); ring.lastChild.textContent = `${name} ${value.toFixed(value < 10 ? 3 : 1)}`; };
    const put = (v, r) => { value = Math.max(min, Math.min(max, v)); set(value); draw(r); app.invalidate(); };
    draw(start);
    followMouse(app, {
      move: (e) => { if (typed) return; const r = Math.hypot(e.clientX - c[0], e.clientY - c[1]); put(perPixel ? r * perPixel : max === 1 ? r / 100 : was * (r / Math.max(1, start)), Math.min(r, max === 1 ? 100 : Infinity)); },
      key: (e) => { if (!/^[\d.]$|^Backspace$/.test(e.key)) return false; typed = e.key === 'Backspace' ? typed.slice(0, -1) : typed + e.key; const v = Number(typed); if (typed && Number.isFinite(v)) put(v, perPixel ? v / perPixel : max === 1 ? v * 100 : start * (v / (was || 1))); return true; },
      end: () => { ring.remove(); app.say(`${name} ${value.toFixed(3)}`); },
      cancel: () => { ring.remove(); set(was); app.invalidate(); },
    });
    return true;
  };
}
/** The pointer moves something until a click or Enter takes it, or Esc or a right click puts it back. */
export function followMouse(app, { move, end, cancel, key = () => false }) {
  const win = app.pointer.doc.defaultView;
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  let on = [];
  const finish = (good) => { for (const [k, f] of on) win.removeEventListener(k, f, true); if (good) end(); else cancel(); };
  on = [
    ['pointermove', (e) => { stop(e); move(e); }], ['pointerdown', (e) => { stop(e); finish(e.button === 0); }], ['contextmenu', stop],
    ['keydown', (e) => { stop(e); if (e.key === 'Escape') finish(false); else if (e.key === 'Enter') finish(true); else key(e); }],
  ];
  for (const [k, f] of on) win.addEventListener(k, f, true);
}

const renameActive = (app) => {
  const o = activeObject(app.doc);
  if (!o) return false;
  const { doc, x, y } = app.pointer;
  const input = h('input', { type: 'text', className: 'text-field', value: o.name, spellcheck: false, dataset: { testid: 'name-input' } });
  const win = doc.defaultView;
  const box = h('div', { className: 'name-popup', dataset: { testid: 'name-popup' }, style: { left: `${Math.max(4, Math.min(win.innerWidth - 248, x - 120))}px`, top: `${Math.max(4, Math.min(win.innerHeight - 70, y - 14))}px` } }, h('span', null, t('Rename Active Object', '활성 오브젝트 이름')), h('div', { className: 'name-line' }, icon('object', 14), input));
  let over = false;
  const end = (keep) => { if (over) return; over = true; box.remove(); const name = input.value.trim(); if (keep && name && name !== o.name) { o.name = name; app.commit(t('Rename', '이름 바꾸기')); } };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
  input.addEventListener('blur', () => end(true));
  doc.querySelector('.app').append(box);
  input.focus(); input.select();
  return true;
};

export function registerCallOps(app) {
  const { ctx } = app;
  const s = app.screens;
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const NAME = given('name', '');
  op('wm.call_menu', 'Call Menu', '메뉴 부르기', 'collapse', (p) => app.callMenu(p.name), [NAME]);
  op('wm.call_menu_pie', 'Call Pie Menu', '파이 메뉴 부르기', 'proportional', (p) => app.callPie(p.name) || app.callMenu(p.name), [NAME]);
  op('wm.call_panel', 'Call Panel', '패널 부르기', 'ed-properties', (p) => app.callPanel(p.name), [NAME, given('keep_open', true)]);
  op('wm.call_asset_shelf_popover', 'Call Asset Shelf Popover', '애셋 고르기', 'ed-assets', () => s.openWindow({ editor: 'assets' }, { id: 'asset-popover', title: t('Assets', '애셋'), name: 'ed-assets', width: 560, height: 380 }), [NAME]);
  op('wm.operator_pie_enum', 'Operator Enum Pie', '작업 고르기 파이 메뉴', 'proportional', (p) => {
    const it = getOp(p.data_path);
    const spec = it?.props.find((x) => x.name === p.prop_string && x.type === 'enum');
    if (!spec || !app.canRun(it.id)) return false;
    return openPie(app, nameOf(it), spec.options.slice(0, 8).map((v) => ({ label: spec.names?.[v] ? t(...spec.names[v]) : enumName(v), icon: it.icon, onClick: () => app.op(it.id, { [spec.name]: v }) })));
  }, [given('data_path', ''), given('prop_string', '')]);

  op('wm.search_menu', 'Search Menu', '메뉴 검색', 'search', () => { searchDialog(app, { what: 'MENU' }); });
  op('wm.search_operator', 'Search Operator', '연산자 검색', 'search', () => { searchDialog(app, { what: 'OPERATOR' }); });
  op('wm.search_single_menu', 'Search Single Menu', '한 메뉴에서 검색', 'search', (p) => { const title = findMenu(app, p.menu_idname); if (!title) return false; searchDialog(app, { menu: title._menu, query: p.initial_query }); return true; }, [given('menu_idname', ''), given('initial_query', '')]);

  const hasTools = { poll: () => s.mounted.some((m) => m.type === 'view3d') };
  const SPACE = given('space_type', 'EMPTY');
  op('wm.tool_set_by_id', 'Set Tool by Name', '이름으로 도구 고르기', 'tool', (p) => app.pickTool(p.name, p.cycle), [NAME, given('cycle', false), given('as_fallback', false), SPACE], hasTools);
  op('wm.tool_set_by_index', 'Set Tool by Index', '번호로 도구 고르기', 'tool', (p) => { const held = s.holderOf(s.active)?.type === 'view3d' ? s.holderOf(s.active) : s.mounted.find((m) => m.type === 'view3d'); const b = held.root.querySelectorAll('.toolbar-t .tool-btn')[p.index]; if (!b) return false; return app.pickTool(b.dataset.testid.replace(/^tool-/, ''), p.cycle); }, [given('index', 0), given('cycle', false), given('expand', true), given('as_fallback', false), SPACE], hasTools);
  op('wm.tool_set_by_brush_type', 'Set Tool by Brush Type', '브러시 종류로 도구 고르기', 'tool-brush', (p) => app.pickTool(`builtin_brush.${p.brush_type}`), [given('brush_type', ''), SPACE], hasTools);
  op('wm.toolbar', 'Toolbar', '도구 모음', 'tool', () => app.toolbarMenu(), [], { ...hasTools, key: 'Shift+Space' });
  op('wm.toolbar_prompt', 'Toolbar Prompt', '글자로 도구 고르기', 'tool', () => app.toolbarPrompt(), [], { ...hasTools, key: 'Alt+Space' });
  op('wm.toolbar_fallback_pie', 'Fallback Tool Pie Menu', '선택 모양 파이 메뉴', 'tool-select', () => openPie(app, t('Select With', '선택 모양'), selectShapes().map(([id, label]) => ({ label, icon: { box: 'tool-box', lasso: 'tool-lasso', circle: 'tool-circle' }[id], checked: (app.settings.selectShape ?? 'box') === id, onClick: () => { app.settings.selectShape = id; app.saveSettings(); app.invalidate(); } }))), [], { ...hasTools, key: 'Alt+W' });

  // ─────────────── radial control
  const painting = () => ['SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'PARTICLE_EDIT', 'SCULPT_CURVES', 'PAINT_GPENCIL'].includes(app.doc.mode);
  const brushValue = (what) => {
    const { doc } = app;
    const tool = app.activeView()?.api.tool;
    const mode = modeOfDoc(doc);
    if (doc.mode === 'PARTICLE_EDIT') return what === 'strength' ? { get: () => hairBrush.strength, set: (v) => { hairBrush.strength = v; }, max: 1 } : { get: () => hairBrush.radius, set: (v) => { hairBrush.radius = Math.round(v); }, min: 2, max: 500, perPixel: 1 };
    const scaled = (get, set) => { const was = get(); return { get, set, min: 0.001, was }; };
    if (what === 'weight' && tool) return { get: () => tool.weight, set: (v) => { tool.weight = v; }, max: 1 };
    if (what === 'strength') return { get: () => tool?.strength ?? activeBrush(doc, mode).values.strength, set: (v) => { if (tool && 'strength' in tool) tool.strength = v; if (mode && doc.paint) setBrushValue(doc, mode, 'strength', v); }, max: 1 };
    if (tool && 'radius' in tool) return scaled(() => tool.radius, (v) => { const k = v / tool.radius; tool.radius = v; if (k !== 1 && mode && doc.paint && app.canRun('brush.scale_size')) getOp('brush.scale_size').exec(ctx, { scalar: Math.min(2, k) }); });
    return null;
  };
  op('wm.radial_control', 'Radial Control', '둥근 조절', 'radius', (p) => {
    const what = /strength/.test(p.data_path_primary) ? 'strength' : /weight/.test(p.data_path_primary) ? 'weight' : /\./.test(p.data_path_primary) && !/size|radius/.test(p.data_path_primary) ? '' : 'size';
    const held = what ? brushValue(what) : null;
    const path = !held && contextValue(ctx, p.data_path_primary);
    const it = held ?? (path && !path.readOnly && typeof path.value === 'number' ? { get: () => path.value, set: (v) => path.set(v), min: path.min, max: path.max } : null);
    if (!it) return false;
    if (p.value !== null) { it.set(Math.max(it.min ?? 0, Math.min(it.max ?? Infinity, p.value))); return true; }
    const name = { size: t('Size', '크기'), strength: t('Strength', '강도'), weight: t('Weight', '가중치') }[what] ?? enumName(p.data_path_primary.split('.').at(-1));
    return app.radial({ ...it, name });
  }, [given('data_path_primary', ''), given('data_path_secondary', ''), given('use_secondary', ''), given('rotation_path', ''), given('color_path', ''), given('release_confirm', false), { name: 'value', type: 'any', def: null, hidden: true }], { poll: () => painting() || true, key: 'F' });

  // ─────────────── what lies under the pointer
  const under = (selector) => { const el = app.pointer.el; return el?.isConnected ? el.closest?.(selector) : null; };
  op('ui.button_execute', 'Press Button', '단추 누르기', 'enter', (p) => { const b = under('button, label.toggle, .menu-item'); if (!b || b.disabled || (p.skip_depressed && b.classList.contains('on'))) return false; b.click(); return true; }, [bool('skip_depressed', 'Skip Depressed', '눌린 것은 건너뛰기')]);
  op('ui.copy_python_command_button', 'Copy Python Command', '파이썬 명령 복사', 'copy', (p) => { const id = p.id || under('[data-op]')?.dataset.op; if (!getOp(id)) return false; ctx.clipboard.write(pyCall(id, {})); app.say(t(`Copied ${pyCall(id, {})}`, `복사했습니다: ${pyCall(id, {})}`)); return true; }, [given('id', '')]);
  const filterOf = () => { const root = (s.holderOf(s.active) ?? {}).root; return root?.querySelector('input[type=search], input[data-testid$=search], input[data-testid$=filter], input[data-testid*=search]') ?? null; };
  const startFilter = () => { const i = filterOf(); if (!i) return false; queueMicrotask(() => { i.focus(); i.select(); }); return true; };
  op('ui.list_start_filter', 'List Filter', '목록 거르기', 'filter', startFilter);
  op('ui.view_start_filter', 'View Filter', '목록에서 찾기', 'search', startFilter, [], { key: 'Ctrl+F' });
  op('ui.view_scroll', 'View Scroll', '목록 굴리기', 'mouse', (p) => { let el = under('*'); while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement; if (!el) return false; const was = el.scrollTop; el.scrollTop += p.delta; return el.scrollTop !== was; }, [given('delta', 60)]);
  op('ui.view_item_rename', 'Rename View Item', '항목 이름 바꾸기', 'rename', () => { const el = under('[data-at], .channel, .asset-card, .ws-tab'); if (!el) return false; if (el.classList.contains('ws-tab')) return s.renameWorkspace(s.workspaces.byId(el.dataset.testid.slice(3))); const target = el.querySelector('.tree-name, .name') ?? el; target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: app.pointer.x, clientY: app.pointer.y })); return true; });
  op('ui.view_drop', 'View Drop', '목록에 놓기', 'ed-outliner', (p) => { const data = p.data ?? app.dragged; const el = under('[data-at], .asset-card'); if (!data || !el) return false; const dt = new DataTransfer(); for (const [k, v] of Object.entries(data)) dt.setData(k, v); return !el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: app.pointer.x, clientY: app.pointer.y })); }, [{ name: 'data', type: 'any', def: null, hidden: true }]);
}
