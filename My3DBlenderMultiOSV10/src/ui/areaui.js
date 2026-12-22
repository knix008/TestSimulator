// The areas of the window as the user handles them: cutting, joining, swapping, filling the window, four views, headers and side panels, windows of their own.
// The trees are core/areas.js; app.screens draws them.
import { closeArea, cutAt, isLeaf, joinAreas, canJoin, leaves, quadAbove, quadBack, quadOf, splitArea, swapAreas } from '../core/areas.js';
import { register } from '../core/ops.js';
import { bool, choice, given } from '../core/opprops.js';
import { setFrame } from '../core/doc.js';
import { toggleFullscreen } from '../platform/native.js';
import { askOp } from './askop.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu, watchMenus } from './menus.js';
import { savePicture } from './screenshots.js';

/** Panels beside what an editor shows. */
const SIDES = '.sidebar-n, .code-side, .side-panel';
/** Blender's kinds of editors, and the ones here that each goes through. */
export const SPACES = { VIEW_3D: ['view3d'], IMAGE_EDITOR: ['image', 'uv'], NODE_EDITOR: ['nodes'], SEQUENCE_EDITOR: ['sequencer'], CLIP_EDITOR: ['clip'], DOPESHEET_EDITOR: ['dopesheet', 'timeline'], GRAPH_EDITOR: ['graph'], NLA_EDITOR: ['nla'], TEXT_EDITOR: ['text'], CONSOLE: ['console'], INFO: ['info'], OUTLINER: ['outliner'], PROPERTIES: ['properties'], FILE_BROWSER: ['files', 'assets'], SPREADSHEET: ['spreadsheet'] };
const SPACE_KEYS = { F2: 'CLIP_EDITOR', F3: 'NODE_EDITOR', F4: 'CONSOLE', F5: 'VIEW_3D', F6: 'GRAPH_EDITOR', F7: 'PROPERTIES', F8: 'SEQUENCE_EDITOR', F9: 'OUTLINER', F10: 'IMAGE_EDITOR', F11: 'TEXT_EDITOR', F12: 'DOPESHEET_EDITOR' };
export const spaceKey = (e) => (e.shiftKey && !e.ctrlKey && !e.altKey ? SPACE_KEYS[e.key] ?? null : null);

export function connectAreas(app) {
  const s = app.screens;
  const docOf = (node) => s.windowOf(node)?.doc ?? document;
  const pointer = { x: 0, y: 0, el: null, doc: document };
  const follow = (win) => win.addEventListener('pointermove', (e) => { if (!e.isTrusted && e.target === window) return; pointer.x = e.clientX; pointer.y = e.clientY; pointer.el = e.target; pointer.doc = win.document; }, true);
  follow(window);
  app.pointer = pointer;
  /** The area at a place of the page. */
  const areaAt = (x, y, doc = document) => s.mounted.find((m) => {
    if ((m.window?.doc ?? document) !== doc) return false;
    const r = m.root.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom && (m.window || !doc.elementFromPoint(x, y)?.closest?.('.popup'));
  })?.area ?? null;
  const here = () => s.active;

  // ─────────────── what is done to a tree
  const free = () => !s.maximized;
  const act = {
    split(node, way, ratio) { if (!node || !isLeaf(node) || !free()) return false; splitArea(node, way, ratio); s.rebuild(node); return true; },
    join(one, two) { const tree = one && s.treeOf(one); if (!free() || !two || !joinAreas(tree, one, two)) return false; s.rebuild(tree); return true; },
    swap(one, two) {
      if (!free() || !one || !two || one === two) return false;
      const [a, b] = [s.windowOf(one), s.windowOf(two)];
      swapAreas(one, two);
      s.rebuild(one); if (a !== b) s.rebuild(two);
      return true;
    },
    close(node) {
      const w = node && s.windowOf(node);
      if (w && w.tree === node) { w.dialog?.close(); return true; }
      if (!node || !free() || !closeArea(s.treeOf(node), node)) return false;
      if (w) s.buildWindow(w); else s.rebuild();
      return true;
    },
  };

  // ─────────────── areas picked or dragged with the mouse: a ghost shows what will be
  const ghost = (doc) => {
    const el = h('div', { className: 'area-ghost', dataset: { testid: 'area-ghost' } }, h('span'));
    doc.querySelector('.app').append(el);
    return {
      show(r, text, name, bad = false) { el.classList.toggle('bad', bad); Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }); el.firstChild.replaceChildren(icon(name, 15), text); el.classList.add('on'); },
      hide() { el.classList.remove('on'); },
      done() { el.remove(); },
    };
  };
  const rectOf = (node) => s.holderOf(node)?.root.getBoundingClientRect();
  /** Follows the mouse until a button is let go (`pressed`) or pressed; `move` shows, `end` does it. */
  const session = (doc, { pressed, move, end }) => {
    const win = doc.defaultView;
    const mark = ghost(doc);
    let last = null;
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    let on = [];
    const finish = (go) => { for (const [k, f] of on) win.removeEventListener(k, f, true); doc.body.classList.remove('picking-area'); mark.done(); if (go && last) end(last); else app.status(''); };
    on = [
      ['pointermove', (e) => { last = e; stop(e); move(e, mark); }],
      ['pointerup', (e) => { stop(e); if (pressed) { last = e; finish(true); } }],
      ['pointerdown', (e) => { stop(e); if (!pressed) { last = e; finish(e.button === 0); } }],
      ['contextmenu', stop],
      ['keydown', (e) => { stop(e); if (e.key === 'Escape') finish(false); }],
    ];
    for (const [k, f] of on) win.addEventListener(k, f, true);
    doc.body.classList.add('picking-area');
    if (!pressed) app.status(t('Click the other area. Esc cancels.', '다른 영역을 클릭하세요. Esc로 취소합니다.'));
    return true;
  };
  const pick = (from, kind) => {
    if (!from || !free() || s.mounted.filter((m) => m.window === s.windowOf(from)).length < 2) return false;
    const doc = docOf(from);
    const can = (to) => Boolean(to && to !== from && (kind === 'swap' || canJoin(s.treeOf(from), from, to)));
    // After the operator's own message has been cleared.
    queueMicrotask(() => session(doc, {
      pressed: false,
      move: (e, mark) => {
        const to = areaAt(e.clientX, e.clientY, doc);
        if (!to || to === from) { mark.hide(); return; }
        mark.show(rectOf(to), kind === 'swap' ? t('Swap with this area', '이 영역과 바꾸기') : can(to) ? t('Join: this area goes', '합치기: 이 영역이 사라집니다') : t('These two do not share a whole edge', '두 영역의 변이 맞지 않습니다'), kind === 'swap' ? 'sync' : 'join', !can(to));
      },
      end: (e) => { app.status(''); const to = areaAt(e.clientX, e.clientY, doc); if (can(to)) app.op(kind === 'swap' ? 'screen.area_swap' : 'screen.area_join', { from, to }); },
    }));
    return true;
  };
  const cornerDown = (node) => (e) => {
    if (e.button !== 0 || !free()) return;
    e.preventDefault(); e.stopPropagation();
    const doc = docOf(node);
    if (e.shiftKey) { app.op('screen.area_dupli', { from: node }); return; }
    const [x0, y0, swap] = [e.clientX, e.clientY, e.ctrlKey || e.metaKey];
    const what = (m) => {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < 10) return null;
      const to = areaAt(m.clientX, m.clientY, doc);
      const r = rectOf(node);
      if (swap) return to && to !== node ? { to, kind: 'swap' } : null;
      if (to && to !== node) return canJoin(s.treeOf(node), node, to) ? { to, kind: 'join' } : null;
      const way = Math.abs(m.clientX - x0) > Math.abs(m.clientY - y0) ? 'h' : 'v';
      const k = way === 'h' ? (m.clientX - r.left) / r.width : (m.clientY - r.top) / r.height;
      return to && k > 0.05 && k < 0.95 ? { to, kind: 'split', way, k, r } : null;
    };
    session(doc, {
      pressed: true,
      move: (m, mark) => {
        const w = what(m);
        if (!w) { mark.hide(); return; }
        if (w.kind === 'split') { const { r } = w; mark.show(w.way === 'h' ? { left: r.left, top: r.top, width: r.width * w.k, height: r.height } : { left: r.left, top: r.top, width: r.width, height: r.height * w.k }, t('Split', '나누기'), w.way === 'h' ? 'split-v' : 'split-h'); } else mark.show(rectOf(w.to), w.kind === 'swap' ? t('Swap', '바꾸기') : t('Join', '합치기'), w.kind === 'swap' ? 'sync' : 'join');
      },
      end: (m) => { const w = what(m); if (!w) return; if (w.kind === 'split') app.op('screen.area_split', { direction: w.way === 'h' ? 'VERTICAL' : 'HORIZONTAL', factor: w.way === 'h' ? w.k : 1 - w.k, from: node }); else app.op(`screen.area_${w.kind}`, { from: node, to: w.to }); },
    });
  };

  // ─────────────── headers and the panels beside
  const sideOf = (node) => [...(s.holderOf(node)?.root.querySelectorAll(SIDES) ?? [])].find((x) => x.offsetWidth) ?? null;
  const widen = (node, w, root = s.holderOf(node)?.root) => {
    if (!root) return;
    if (w) node.sideWidth = Math.round(Math.max(150, Math.min(root.clientWidth * 0.8, w)));
    root.classList.toggle('side-sized', Boolean(node.sideWidth));
    if (node.sideWidth) root.style.setProperty('--side-width', `${node.sideWidth}px`);
  };
  /** The edge of the panel beside: near it the pointer takes hold of it. */
  const edge = (root, node) => {
    const near = (e) => {
      const side = e.target.closest?.(SIDES) ?? sideOf(node);
      if (!side || !root.contains(side) || side.classList.contains('collapsed')) return null;
      const [r, whole] = [side.getBoundingClientRect(), root.getBoundingClientRect()];
      const left = r.left + r.right < whole.left + whole.right;
      return Math.abs(e.clientX - (left ? r.right : r.left)) < 4 && e.clientY > r.top && e.clientY < r.bottom ? { left, width: r.width } : null;
    };
    let held = false;
    root.addEventListener('pointermove', (e) => { if (!held && !e.buttons) root.classList.toggle('at-edge', Boolean(near(e))); }, true);
    root.addEventListener('pointerleave', () => { if (!held) root.classList.remove('at-edge'); });
    root.addEventListener('pointerdown', (e) => {
      const at = e.button === 0 && near(e);
      if (!at) return;
      e.preventDefault(); e.stopPropagation();
      const win = root.ownerDocument.defaultView;
      held = true;
      const move = (m) => { widen(node, at.width + (m.clientX - e.clientX) * (at.left ? 1 : -1)); app.invalidate(); };
      const up = () => { held = false; win.removeEventListener('pointermove', move, true); win.removeEventListener('pointerup', up, true); };
      win.addEventListener('pointermove', move, true);
      win.addEventListener('pointerup', up, true);
    }, true);
  };
  const dress = (root, node) => {
    widen(node, 0, root);
    edge(root, node);
    if (s.maximized !== node) for (const at of ['bottom-left', 'bottom-right']) root.append(h('span', { className: `area-corner ${at}`, title: t('Drag inside: split. Drag over a neighbour: join. Ctrl: swap. Shift: new window.', '안으로 끌기: 나누기. 옆 영역으로 끌기: 합치기. Ctrl: 바꾸기. Shift: 새 창.'), dataset: { testid: `corner-${at}` }, onPointerdown: cornerDown(node) }));
    if (node.headerHidden) root.append(h('button', { type: 'button', className: 'area-header-back', title: t('Show Header', '머리글 표시'), dataset: { testid: 'header-back' }, onClick: () => app.op('screen.region_toggle', { region_type: 'HEADER', from: node }) }, icon(node.headerBottom ? 'up' : 'down', 10)));
  };
  const region = {
    HEADER(node) { if (node.headerHidden) delete node.headerHidden; else node.headerHidden = true; s.rebuild(node); return true; },
    UI(node) {
      const held = s.holderOf(node);
      const { api } = held.instance;
      if (held.type === 'view3d') { api.state.sidebar = !api.state.sidebar; app.invalidate(); return true; }
      if (api?.toggleSide) { api.toggleSide(); return true; }
      const fold = held.root.querySelector('.side-panel .side-fold');
      if (fold) { fold.click(); return true; }
      return false;
    },
    TOOLS(node) { const held = s.holderOf(node); if (held.type !== 'view3d') return false; held.instance.api.state.toolbar = !held.instance.api.state.toolbar; app.invalidate(); return true; },
  };
  const hasSide = (node) => { const held = s.holderOf(node); return Boolean(held && (held.type === 'view3d' || held.instance.api?.toggleSide || held.root.querySelector('.side-panel'))); };

  // ─────────────── windows of areas
  let count = 0;
  const openWindow = (tree, { title = null, name = 'split-v', width = 760, height = 520, id = null, onOpen = null } = {}) => {
    const old = id && s.windows.find((w) => w.id === id);
    if (old) { old.dialog?.focus(); return true; }
    count += 1;
    const root = h('div', { className: 'area-window', dataset: { testid: 'area-window' } });
    const w = { id: id ?? `window-${count}`, tree, root, doc: document, dialog: null, title: title ?? `${t('Window', '창')} ${count + 1}` };
    s.windows.push(w);
    openDialog({
      id: w.id, title: w.title, icon: name, width, height, body: root, modal: false, escape: false, resizable: true,
      onClose: () => { s.disposeEditors(w); s.windows.splice(s.windows.indexOf(w), 1); app.invalidate(); },
    }).then((d) => {
      w.dialog = d;
      if (d.doc) {
        w.doc = d.doc;
        const { win } = d.popout;
        watchMenus(win);
        follow(win);
        app.watchPress(win);
        app.watchView?.(win);
        win.addEventListener('keydown', app.onKeydown);
        // What is dragged here is followed on the main window by the editors.
        for (const kind of ['pointermove', 'pointerup', 'pointercancel']) win.addEventListener(kind, (e) => window.dispatchEvent(new PointerEvent(kind, { clientX: e.clientX, clientY: e.clientY, button: e.button, buttons: e.buttons, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, pointerId: e.pointerId, pointerType: e.pointerType })));
      }
      s.buildWindow(w);
      onOpen?.(w);
    });
    return true;
  };
  const copyOf = (node) => JSON.parse(JSON.stringify({ ...node, before: undefined }, (k, v) => (k[0] === '_' || typeof v === 'function' ? undefined : v)));

  Object.assign(s, { act, areaAt, dress, sideOf, openWindow, copyOf, region, widen, hasSide, pickArea: pick });
  const row = (id, label, name, props, { tail = '', ...more } = {}) => ({ label, icon: name, testid: `area-${id.split('.')[1]}${tail}`, op: id, onClick: () => app.op(id, props), ...more });
  /** The line between two areas: what is on either side of it where it was clicked. */
  s.dividerRows = (node, e) => {
    const doc = e.target.ownerDocument;
    const [dx, dy] = node.split === 'h' ? [7, 0] : [0, 7];
    const [one, two] = [areaAt(e.clientX - dx, e.clientY - dy, doc), areaAt(e.clientX + dx, e.clientY + dy, doc)];
    if (!one || !two) return [];
    const side = node.split === 'h';
    const joins = canJoin(s.treeOf(one), one, two);
    return [
      { label: t('Vertical Split', '세로 분할'), icon: 'split-v', testid: 'line-split-v', onClick: () => act.split(one, 'h', 0.5) },
      { label: t('Horizontal Split', '가로 분할'), icon: 'split-h', testid: 'line-split-h', onClick: () => act.split(one, 'v', 0.5) },
      null,
      ...(joins ? [row('screen.area_join', side ? t('Join: Keep the Left', '합치기: 왼쪽 남기기') : t('Join: Keep the Upper', '합치기: 위쪽 남기기'), 'join', { from: one, to: two }, { tail: '-first' }),
        row('screen.area_join', side ? t('Join: Keep the Right', '합치기: 오른쪽 남기기') : t('Join: Keep the Lower', '합치기: 아래쪽 남기기'), 'join', { from: two, to: one }, { tail: '-second' })] : []),
      row('screen.area_swap', t('Swap Areas', '영역 바꾸기'), 'sync', { from: one, to: two }),
    ];
  };
  s.areaRows = (node) => {
    const alone = s.mounted.filter((m) => m.window === s.windowOf(node)).length < 2;
    const quad = quadAbove(s.treeOf(node), node);
    const whole = Boolean(s.maximized);
    return [
      ...(alone || whole ? [] : [row('screen.area_join', t('Join with Another...', '다른 영역과 합치기...'), 'join', { from: node, pick: true }, { tail: '-pick' }), row('screen.area_swap', t('Swap with Another...', '다른 영역과 바꾸기...'), 'sync', { from: node, pick: true })]),
      row('screen.area_dupli', t('Duplicate into New Window', '새 창으로 복제'), 'duplicate', { from: node }),
      ...(s.windowOf(node) ? [row('screen.area_close', t('Close Area', '영역 닫기'), 'close', { from: node })] : []),
      ...(node.editor === 'view3d' && !whole ? [row('screen.region_quadview', quad ? t('Back to One View', '한 화면으로') : t('Quad View', '네 방향 보기'), 'grid', { from: node }, { shortcut: 'Ctrl Alt Q' }), ...app.quads.rows(node)] : []),
      null,
      row('screen.region_toggle', node.headerHidden ? t('Show Header', '머리글 표시') : t('Hide Header', '머리글 숨기기'), node.headerHidden ? 'eye' : 'eye-off', { region_type: 'HEADER', from: node }, { tail: '-header' }),
      row('screen.region_flip', node.headerBottom ? t('Header to Top', '머리글을 위로') : t('Header to Bottom', '머리글을 아래로'), 'flip-y', { region_type: 'HEADER', from: node }, { tail: '-header' }),
      row('screen.header_toggle_menus', node.menusHidden ? t('Show Header Menus', '머리글 메뉴 표시') : t('Hide Header Menus', '머리글 메뉴 숨기기'), 'collapse', { from: node }),
      ...(hasSide(node) ? [row('screen.region_toggle', t('Show or Hide Side Panel', '옆 패널 표시·숨김'), 'ed-properties', { region_type: 'UI', from: node }, { tail: '-side' }), row('screen.region_flip', t('Side Panel to the Other Side', '옆 패널을 반대쪽으로'), 'flip-x', { region_type: 'UI', from: node }, { tail: '-side' })] : []),
    ];
  };
}

/** The operators of the areas, screens and windows. */
export function registerAreaOps(app) {
  const s = app.screens;
  const { pointer } = app;
  const { act, areaAt, openWindow, copyOf, sideOf } = s;
  const here = () => s.active;
  const FROM = { name: 'from', type: 'any', def: null, hidden: true };
  const TO = { name: 'to', type: 'any', def: null, hidden: true };
  const PLACE = (name) => ({ name, type: 'any', def: () => [0, 0], hidden: true });
  const quiet = { undo: false };
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `screen.${id}`, en, ko, icon: name, props, exec: (ctx, p) => (exec(p, ctx) === false ? 'CANCELLED' : undefined), ...quiet, ...more });
  // Places are counted as Blender does: in pixels, from the lower left corner of the window.
  const byPlace = (xy) => (xy?.[0] || xy?.[1] ? areaAt(xy[0], window.innerHeight - xy[1]) : null);
  const some = { poll: () => Boolean(here()) };
  op('area_split', 'Split Area', '영역 나누기', 'split-v', (p) => act.split(p.from ?? byPlace(p.cursor) ?? here(), p.direction === 'VERTICAL' ? 'h' : 'v', p.direction === 'VERTICAL' ? p.factor : 1 - p.factor), [choice('direction', 'Direction', '방향', 'HORIZONTAL', ['HORIZONTAL', 'VERTICAL']), { name: 'factor', en: 'Factor', ko: '비율', type: 'number', def: 0.5, min: 0, max: 1, step: 0.05 }, PLACE('cursor'), FROM], some);
  op('area_join', 'Join Area', '영역 합치기', 'join', (p) => { const from = p.from ?? byPlace(p.source_xy) ?? here(); const to = p.to ?? byPlace(p.target_xy); return to && !p.pick ? act.join(from, to) : s.pickArea(from, 'join'); }, [PLACE('source_xy'), PLACE('target_xy'), FROM, TO, given('pick', false)], some);
  op('area_swap', 'Swap Areas', '영역 바꾸기', 'sync', (p) => { const from = p.from ?? here(); const to = p.to ?? byPlace(p.cursor); return to && !p.pick ? act.swap(from, to) : s.pickArea(from, 'swap'); }, [PLACE('cursor'), FROM, TO, given('pick', false)], some);
  op('area_move', 'Move Area Edges', '영역 경계 옮기기', 'move4', (p) => {
    const r = s.screen.getBoundingClientRect();
    const found = p.delta && !s.maximized && cutAt(s.tree, (p.x - r.left) / r.width, (window.innerHeight - p.y - r.top) / r.height, [8 / r.width, 8 / r.height]);
    if (!found) return false;
    const { node, size } = found;
    node.ratio = Math.max(0.05, Math.min(0.95, node.ratio + (node.split === 'h' ? p.delta / r.width : -p.delta / r.height) / size));
    s.rebuild();
    return true;
  }, [given('x', 0), given('y', 0), given('delta', 0)]);
  op('area_close', 'Close Area', '영역 닫기', 'close', (p) => act.close(p.from ?? here()), [FROM], some);
  op('area_dupli', 'Duplicate Area into New Window', '영역을 새 창으로 복제', 'duplicate', (p) => { const node = p.from ?? here(); return node ? openWindow(copyOf(node), { title: nameOf(s.EDITORS[node.editor]), name: s.EDITORS[node.editor].icon }) : false; }, [FROM], some);
  op('area_options', 'Area Options', '영역 옵션', 'settings', () => { const node = here(); if (!node) return false; openMenu(s.areaMenu(node), pointer.x, pointer.y); return true; }, [], some);
  op('screen_full_area', 'Toggle Maximize Area', '영역 최대화 전환', 'maximize2', (p) => { const node = s.maximized ?? here(); if (!node || s.windowOf(node)) return false; s.toggleMaximize(node, p.use_hide_panels); return true; }, [bool('use_hide_panels', 'Hide Panels', '패널 숨기기')], some);
  op('back_to_previous', 'Back to Previous Screen', '이전 화면으로', 'restore', () => s.leaveMaximized(), [], { poll: () => Boolean(s.maximized) });
  op('region_toggle', 'Toggle Region', '패널 표시 전환', 'eye', (p) => { const node = p.from ?? here(); return Boolean(node && s.region[p.region_type]?.(node)); }, [choice('region_type', 'Region Type', '패널 종류', 'WINDOW', ['WINDOW', 'HEADER', 'UI', 'TOOLS']), FROM], some);
  op('region_flip', 'Flip Region', '패널 반대쪽으로', 'flip-x', (p) => {
    const node = p.from ?? here();
    if (!node) return false;
    const kind = p.region_type || (pointer.el?.closest?.(`${SIDES}, .toolbar-t`) ? 'UI' : 'HEADER');
    if (kind === 'UI' && !s.hasSide(node)) return false;
    const key = kind === 'HEADER' ? 'headerBottom' : 'sideLeft';
    if (node[key]) delete node[key]; else node[key] = true;
    s.rebuild(node);
    return true;
  }, [given('region_type', ''), FROM], { ...some, key: globalThis.__TAURI_INTERNALS__ ? 'F5' : 'Alt+F5' });
  op('region_scale', 'Scale Region Size', '패널 크기 조절', 'mirror', (p) => { const node = p.from ?? here(); const side = node && sideOf(node); if (!side || !p.delta) return false; s.widen(node, side.getBoundingClientRect().width + p.delta); return true; }, [given('delta', 0), FROM], some);
  op('region_context_menu', 'Region', '패널 메뉴', 'collapse', () => { const node = here(); if (!node) return false; const rows = s.areaRows(node); openMenu(rows.slice(rows.indexOf(null) + 1), pointer.x, pointer.y); return true; }, [], some);
  op('region_quadview', 'Toggle Quad View', '네 방향 보기 전환', 'grid', (p) => {
    const node = p.from ?? here();
    if (node?.editor !== 'view3d' || s.maximized) return false;
    const quad = quadAbove(s.treeOf(node), node);
    if (quad) quadBack(quad); else quadOf(node);
    s.rebuild(quad ?? node);
    return true;
  }, [FROM], { poll: () => here()?.editor === 'view3d', key: 'Ctrl+Alt+Q' });
  op('header_toggle_menus', 'Expand/Collapse Header Menus', '머리글 메뉴 접기·펼치기', 'collapse', (p) => { const node = p.from ?? here(); if (!node) return false; if (node.menusHidden) delete node.menusHidden; else node.menusHidden = true; s.rebuild(node); return true; }, [FROM], some);
  op('space_type_set_or_cycle', 'Cycle Space Type Set', '에디터 종류 바꾸기', 'ed-view3d', (p) => {
    const node = p.from ?? here();
    const list = SPACES[p.space_type];
    if (!node || !list) return false;
    const i = list.indexOf(node.editor);
    if (p.space_type === 'NODE_EDITOR' && i === 0) { const kinds = ['SHADER', 'COMPOSITOR', 'GEOMETRY']; const state = node.state ??= {}; state.tree = kinds[(kinds.indexOf(state.tree ?? node.tree) + 1) % kinds.length]; s.rebuild(node); return true; }
    const next = list[(i + 1) % list.length];
    if (next === node.editor) return false;
    s.setEditor(node, next);
    return true;
  }, [choice('space_type', 'Type', '종류', 'VIEW_3D', Object.keys(SPACES)), FROM], some);
  op('space_context_cycle', 'Cycle Space Context', '속성 탭 넘기기', 'ed-properties', (p) => {
    const held = s.holderOf(here())?.type === 'properties' ? s.holderOf(here()) : s.mounted.find((m) => m.type === 'properties');
    const tabs = [...(held?.root.querySelectorAll('.props-tab') ?? [])];
    if (tabs.length < 2) return false;
    const i = tabs.findIndex((x) => x.classList.contains('on'));
    tabs[(i + (p.direction === 'PREV' ? -1 : 1) + tabs.length) % tabs.length].click();
    return true;
  }, [choice('direction', 'Direction', '방향', 'NEXT', ['PREV', 'NEXT'])], { poll: () => s.mounted.some((m) => m.type === 'properties') });
  op('spacedata_cleanup', 'Clean Up Space Data', '에디터 기록 정리', 'clear', () => {
    let n = 0;
    for (const tree of [...s.workspaces.list.flatMap((w) => w.screens.filter(Boolean)), ...s.windows.map((w) => w.tree)]) for (const x of leaves(tree)) if (x.before) { n += Object.keys(x.before).length; delete x.before; }
    if (n) app.say(t(`Forgot what ${n} earlier editors looked like`, `이전 에디터 상태 ${n}개를 지웠습니다`));
    return n > 0;
  });

  // ─────────────── whole screens of one workspace
  const ws = () => s.workspace;
  const shown = () => { s.leaveMaximized(); s.buildScreen(); app.invalidate(); return true; };
  op('new', 'New Screen', '새 화면', 'add', () => { s.workspaces.newScreen(ws()); return shown(); });
  op('delete', 'Delete Screen', '화면 삭제', 'delete', () => s.workspaces.deleteScreen(ws()) && shown(), [], { poll: () => ws().screens.length > 1 });
  op('screen_set', 'Set Screen', '화면 넘기기', 'next', (p) => s.workspaces.cycleScreen(ws(), p.delta < 0 ? -1 : 1) && shown(), [{ name: 'delta', en: 'Delta', ko: '방향', type: 'int', def: 1, min: -1, max: 1 }], { poll: () => ws().screens.length > 1 });
  op('workspace_cycle', 'Cycle Workspace', '워크스페이스 넘기기', 'next', (p) => { const next = s.workspaces.next(ws(), p.direction === 'PREV' ? -1 : 1); if (next === ws()) return false; app.setWorkspace(next.id); return true; }, [choice('direction', 'Direction', '방향', 'NEXT', ['PREV', 'NEXT'])], { key: 'Ctrl+PageDown' });

  // ─────────────── playing
  op('animation_play', 'Play Animation', '애니메이션 재생', 'play', (p) => { app.playSync = p.sync; app.togglePlay(p.reverse); return true; }, [bool('reverse', 'Play in Reverse', '거꾸로 재생'), bool('sync', 'Sync', '늦으면 프레임 건너뛰기', true)], { key: 'Space' });
  op('animation_cancel', 'Cancel Animation', '재생 취소', 'stop', (p, ctx) => { if (!app.playing) return false; app.togglePlay(); if (p.restore_frame && app.playedFrom != null) setFrame(ctx.doc, app.playedFrom); return true; }, [bool('restore_frame', 'Restore Frame', '처음 프레임으로', true)], { poll: () => app.playing });

  // ─────────────── windows and pictures
  op('drivers_editor_show', 'Show Drivers Editor', '드라이버 에디터 열기', 'drivers', () => openWindow({ editor: 'graph', state: { mode: 'DRIVERS' } }, { id: 'drivers', title: t('Drivers', '드라이버'), name: 'drivers', width: 820, height: 480 }));
  op('info_log_show', 'Show Info Log', '작업 기록 열기', 'ed-info', () => openWindow({ editor: 'info' }, { id: 'info-log', title: t('Info Log', '작업 기록'), name: 'ed-info', width: 620, height: 400 }));
  op('userpref_show', 'Preferences...', '환경 설정...', 'settings', (p) => {
    if (p.section === 'KEYMAP') app.openKeymap(); else if (p.section === 'ADDONS') app.openAddons(); else app.openSettings({ INTERFACE: 'interface', VIEWPORT: 'viewport', THEMES: 'themes', INPUT: 'mouse', NAVIGATION: 'navigation', SYSTEM: 'system', SAVE_LOAD: 'files', FILE_PATHS: 'files' }[p.section]);
    return true;
  }, [choice('section', 'Section', '항목', 'INTERFACE', ['INTERFACE', 'VIEWPORT', 'ADDONS', 'THEMES', 'INPUT', 'NAVIGATION', 'KEYMAP', 'SYSTEM', 'SAVE_LOAD', 'FILE_PATHS'])]);
  op('screenshot', 'Save Screenshot', '화면 그림 저장', 'camera', () => { savePicture(app, document.querySelector('.app'), 'screenshot.png'); return true; });
  op('screenshot_area', 'Save Screenshot (Editor)', '에디터 그림 저장', 'crop-box', (p) => { const held = s.holderOf(p.from ?? here()); if (!held) return false; savePicture(app, held.root, `screenshot_${held.type}.png`); return true; }, [FROM], some);
  const wm = (id, en, ko, name, exec, more = {}) => register({ id: `wm.${id}`, en, ko, icon: name, ...quiet, exec: () => (exec() === false ? 'CANCELLED' : undefined), ...more });
  wm('window_new', 'New Window', '새 창', 'add', () => { const node = here(); return node ? openWindow(copyOf(node)) : false; });
  wm('window_new_main', 'New Main Window', '새 큰 창', 'split-v', () => openWindow(copyOf(s.tree), { width: Math.min(1180, window.innerWidth - 60), height: Math.min(760, window.innerHeight - 60) }));
  wm('window_close', 'Close Window', '창 닫기', 'close', () => { const w = s.windowOf(here()) ?? s.windows.at(-1); if (w) w.dialog?.close(); else app.tools.requestClose(); });
  wm('window_fullscreen_toggle', 'Toggle Window Fullscreen', '전체 화면 전환', 'fullscreen', () => { toggleFullscreen(); }, { key: 'F11' });

  const entry = (id, props, label, name, shortcut = null, tail = '') => ({ label, icon: name, op: id, testid: `win-${id}${tail}`, disabled: !app.canRun(id), shortcut, onClick: () => app.op(id, props) });
  s.windowRows = () => [
    null,
    entry('wm.window_new', {}, t('New Window', '새 창'), 'add'), entry('wm.window_new_main', {}, t('New Main Window', '새 큰 창'), 'split-v'),
    ...s.windows.map((w) => ({ label: `${t('Close', '닫기')}: ${w.title}`, icon: 'close', testid: `win-close-${w.id}`, onClick: () => w.dialog?.close() })),
    null,
    entry('screen.workspace_cycle', {}, t('Next Workspace', '다음 워크스페이스'), 'next', 'Ctrl PgDn'), entry('screen.workspace_cycle', { direction: 'PREV' }, t('Previous Workspace', '이전 워크스페이스'), 'prev', 'Ctrl PgUp', '-prev'),
    { label: t('Screens of This Workspace', '이 워크스페이스의 화면'), icon: 'ed-view3d', testid: 'win-screens', items: () => [...ws().screens.map((_, i) => ({ label: `${t('Screen', '화면')} ${i + 1}`, icon: 'ed-view3d', checked: i === ws().at, onClick: () => { ws().at = i; shown(); } })), null, entry('screen.new', {}, t('New Screen', '새 화면'), 'add'), ...(ws().screens.length > 1 ? [entry('screen.delete', {}, t('Delete Screen', '화면 삭제'), 'delete')] : [])] },
    entry('screen.spacedata_cleanup', {}, t('Forget Earlier Editors', '이전 에디터 상태 지우기'), 'clear'),
    null,
    entry('screen.info_log_show', {}, t('Info Log', '작업 기록'), 'ed-info'), entry('screen.drivers_editor_show', {}, t('Drivers Editor', '드라이버 에디터'), 'drivers'),
  ];
  s.pictureRows = () => { const from = here(); return [null, entry('screen.screenshot', {}, t('Save Screenshot...', '화면 그림 저장...'), 'camera'), entry('screen.screenshot_area', { from }, t('Save Screenshot of This Editor...', '이 에디터 그림 저장...'), 'crop-box'), ...(app.canRun('wm.set_stereo_3d') ? [{ ...entry('wm.set_stereo_3d', {}, t('Set Stereo 3D...', '스테레오 3D 표시...'), 'stereo'), onClick: () => { const m = app.doc.render.multiview.stereo ?? {}; askOp(app, 'wm.set_stereo_3d', { height: 250, values: { display_mode: m.display, anaglyph_type: m.anaglyph, interlace_type: m.interlace, use_interlace_swap: m.swap, use_sidebyside_crosseyed: m.crosseyed } }); } }] : [])]; };
}
