// The Outliner: the scene, or the whole file, as a tree. Rows come from core/outlinertree.js; what is done to them goes through the outliner.*
// operators. Click picks (Ctrl adds, Shift takes a range), double click renames, dragging a name moves, links, parents or orders, and dragging
// over empty space draws a box. The switches on the right are dragged over too.
import { getOp } from '../../core/ops.js';
import { ROW_HEIGHT, columnValue, dropAction, setColumn } from '../../core/outlineract.js';
import { renameRow, rowsFor } from '../../core/outlinerops.js';
import { COLUMNS, DISPLAY_MODES, FILTERS, OBJECT_STATES, newOutliner, outlinerRows, rowSelected } from '../../core/outlinertree.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { enumName, nameOf, t } from '../i18n.js';
import { openMenu, openMenuBelow } from '../menus.js';
import { rowMenu, tagMark } from '../outlinermenus.js';

const MODE_NAMES = {
  SCENES: ['Scenes', '씬', 'scene'], VIEW_LAYER: ['View Layer', '뷰 레이어', 'view-layer'], SEQUENCE: ['Video Sequencer', '비디오 시퀀서', 'ed-sequencer'],
  LIBRARIES: ['Whole File', '파일 전체', 'folder'], DATA_API: ['Data API', '데이터 API', 'data'], ORPHAN_DATA: ['Unused Data', '안 쓰는 데이터', 'unlink'],
};
/** A column's icon lit and unlit, and what it is for. */
const COLUMN_LOOK = {
  exclude: ['box-on', 'box-off', 'In the View Layer', '뷰 레이어에 넣기'], select: ['select', 'select', 'Selectable', '선택 가능'], hide: ['eye', 'eye-off', 'Show in the Viewports', '뷰포트에 보이기'],
  viewport: ['monitor', 'monitor', 'Enabled in the Viewports', '뷰포트에서 사용'], render: ['camera-render', 'camera-render', 'Enabled in Renders', '렌더에서 사용'],
  holdout: ['holdout', 'holdout', 'Holdout', '홀드아웃'], indirect: ['indirect', 'indirect', 'Indirect Only', '간접광에만'],
};
const states = new WeakMap(); // area → state, kept while areas are laid out anew
/** Longer lists only draw what can be seen. */
const WINDOWED = 300;

export function createOutliner(app, el, area = null) {
  const state = (area && states.get(area)) ?? newOutliner(area?.mode);
  if (area) states.set(area, state);
  const list = h('div', { className: 'outliner-list' });
  const root = h('div', { className: 'scroll-y outliner', tabIndex: -1, dataset: { testid: 'outliner' } }, list);
  el.append(root);
  let rows = [];
  let renaming = null;
  let boxing = null; // null, or { mode } while a box is waited for
  let dragged = null;
  let sweep = null; // a switch dragged over several rows
  let pointerAt = null;
  let buildHeader = () => {};

  /** Operators work on the Outliner last used. */
  const use = () => {
    const { ctx } = app;
    ctx.outliner = state;
    ctx.showOutlinerRow = (key) => scrollTo(key);
    ctx.renameRow = (key) => { renaming = key; scrollTo(key); };
    ctx.boxOutliner = (mode) => { boxing = { mode }; root.classList.add('boxing'); };
  };
  const op = (id, props) => { use(); return app.op(id, props); };
  const scrollTo = (key) => {
    rows = outlinerRows(app.doc, state);
    const at = rows.findIndex((r) => r.key === key);
    if (at < 0) return;
    const top = at * ROW_HEIGHT;
    list.style.height = `${rows.length * ROW_HEIGHT}px`;
    if (top < root.scrollTop || top + ROW_HEIGHT > root.scrollTop + root.clientHeight) root.scrollTop = Math.max(0, top - root.clientHeight / 2);
    app.invalidate();
  };

  // ─────────────── rows

  const renameField = (row) => {
    let done = false;
    const end = (value) => {
      if (done) return;
      done = true;
      renaming = null;
      if (value && value !== row.name && renameRow(app.doc, row, value)) app.changed('Rename', true); else draw();
    };
    const input = h('input', { className: 'rename-input', value: row.name, dataset: { testid: 'rename-input' },
      onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') end(null); },
      onBlur: () => end(input.value.trim()) });
    queueMicrotask(() => { input.focus(); input.select(); });
    return input;
  };
  const canRename = (row) => !row.root && !['group', 'anim', 'drivers', 'nla', 'property', 'action'].includes(row.kind);

  const withColumns = () => ['VIEW_LAYER', 'SCENES', 'SEQUENCE'].includes(state.mode);
  const switches = (row) => (withColumns() ? COLUMNS.filter((c) => state.filter.columns.includes(c)) : []).map((column) => {
    const value = columnValue(app.doc, row, column);
    if (value === null) return h('span', { className: 'ol-cell' });
    const [on, off, en, ko] = COLUMN_LOOK[column];
    // Holdout and Indirect Only come unlit; the others lit.
    const special = column === 'holdout' || column === 'indirect';
    const look = special ? (value ? ' lit' : ' dim') : value ? '' : ' dim';
    const help = t('Shift: what is inside too · Ctrl: only this one · drag: several', 'Shift: 안에 있는 것까지 · Ctrl: 이것만 · 끌기: 여러 개');
    return h('button', { type: 'button', className: `icon-btn ol-cell${look}`, title: `${t(en, ko)}\n${help}`, dataset: { column, testid: `ol-${column}-${row.name}` } }, icon(value ? on : off, 13));
  });

  /** Small marks of what a folded object holds; a click goes to it. */
  const contents = (row) => {
    if (row.kind !== 'object' || state.open[row.key] === true || !state.filter.contents) return null;
    const o = row.item;
    const marks = [
      ['modifiers', 'modifier', t(`Modifiers: ${o.modifiers?.length}`, `모디파이어 ${o.modifiers?.length}개`)], ['constraints', 'constraint', t(`Constraints: ${o.constraints?.length}`, `컨스트레인트 ${o.constraints?.length}개`)],
      ['particles', 'particles', t(`Particle systems: ${o.particles?.length}`, `파티클 시스템 ${o.particles?.length}개`)],
    ].filter(([key]) => o[key]?.length);
    return marks.length ? h('span', { className: 'ol-marks' }, marks.map(([key, name, title]) => h('span', { title, dataset: { holds: key } }, icon(name, 12)))) : null;
  };

  const testidOf = (row) => (row.kind === 'object' ? `outliner-${row.name}` : row.kind === 'collection' ? `collection-${row.name}` : `ol-${row.kind}-${row.name}`);
  const isActive = (row) => {
    const { doc } = app;
    if (row.kind === 'object') return doc.activeId === row.id;
    if (row.kind === 'collection') return doc.activeCollection === row.id;
    if (row.kind === 'layer') return row.scene === doc.activeScene && (doc.activeViewLayer ?? doc.viewLayers?.[0]?.id) === row.id;
    return Boolean(row.active);
  };
  /** Linked from another file, or overridden here. */
  const linkMark = (row) => (row.linked && row.kind !== 'library'
    ? h('span', { className: `ol-linked ${row.linked === 'OVERRIDE' ? 'override' : ''}`, title: row.linked === 'OVERRIDE' ? t('Library override: changed here, the rest follows its file', '라이브러리 재정의: 여기서 바꾼 것 외에는 원본 파일을 따릅니다') : t('Linked from another file', '다른 파일에서 링크됨'), dataset: { testid: `ol-linked-${row.name}` } }, icon(row.linked === 'OVERRIDE' ? 'edit' : 'link', 12))
    : null);
  const rowLook = (row, index) => {
    const { doc } = app;
    const tag = row.kind === 'collection' && row.item.colorTag;
    const off = (row.kind === 'object' || row.kind === 'collection') && (columnValue(doc, row, 'hide') === false || columnValue(doc, row, 'exclude') === false);
    const classes = ['tree-row', rowSelected(doc, state, row) && 'selected', isActive(row) && 'active', row.kind === 'collection' && 'is-collection', row.dim && 'dim', row.hit && 'hit', off && 'off'];
    const editing = renaming === row.key;
    const keeps = row.users !== undefined && !['OBJECT', 'COLLECTION', 'SCENE'].includes(row.idKind);
    return h('div', { className: classes.filter(Boolean).join(' '), style: { paddingLeft: `${row.depth * 14 + 4}px` }, dataset: { testid: testidOf(row), at: String(index) } },
      h('span', { className: 'twist' }, row.twist === null ? null : icon(row.twist ? 'down' : 'right', 10)),
      h('span', { className: 'ol-grab', draggable: !editing }, tag ? tagMark(tag) : icon(row.icon, 14), editing ? null : h('span', { className: 'tree-name' }, row.en ? nameOf(row) : row.name)),
      editing ? renameField(row) : null,
      contents(row),
      linkMark(row),
      row.kind === 'library' ? h('span', { className: `ol-value${row.missing ? ' ol-missing' : ''}`, title: row.path ?? '' }, row.missing ? t('missing', '없음') : row.path ?? t('chosen file', '고른 파일')) : null,
      row.value ? h('span', { className: 'ol-value' }, row.value) : null,
      h('span', { className: 'ol-fill' }),
      row.users !== undefined || row.count ? h('span', { className: 'ol-users', title: row.count ? t('How many there are', '개수') : t('Users', '쓰는 곳') }, row.count ?? row.users) : null,
      keeps ? h('button', { type: 'button', className: `icon-btn ol-cell${row.fake ? ' lit' : ' dim'}`, title: t('Keep it, even when nothing uses it', '쓰는 곳이 없어도 남기기'), dataset: { fake: '1', testid: `ol-keep-${row.name}` } }, icon('shield', 13)) : null,
      ...switches(row));
  };

  function draw() {
    const all = rows.length <= WINDOWED;
    const first = all ? 0 : Math.max(0, Math.floor(root.scrollTop / ROW_HEIGHT) - 10);
    const last = all ? rows.length : Math.min(rows.length, Math.ceil((root.scrollTop + root.clientHeight) / ROW_HEIGHT) + 10);
    list.style.height = `${rows.length * ROW_HEIGHT}px`;
    list.style.paddingTop = `${first * ROW_HEIGHT}px`;
    list.replaceChildren(...rows.slice(first, last).map((r, i) => rowLook(r, first + i)), ...(rows.length ? [] : [h('div', { className: 'ol-none' }, state.search ? t('Nothing has that name.', '그런 이름이 없습니다.') : nothing())]));
  }
  function update() {
    const { activeElement } = root.ownerDocument;
    if (sweep || dragged || (renaming && activeElement?.classList.contains('rename-input') && root.contains(activeElement))) return;
    if (!app.ctx.outliner) use();
    rows = outlinerRows(app.doc, state);
    draw();
    buildHeader();
  }
  const nothing = () => ({ ORPHAN_DATA: t('No unused data.', '안 쓰는 데이터가 없습니다.'), SEQUENCE: t('No strips.', '스트립이 없습니다.') })[state.mode] ?? t('Nothing to show.', '보일 것이 없습니다.');
  root.addEventListener('scroll', () => { if (rows.length > WINDOWED && !renaming && !dragged) draw(); }, { passive: true });
  root.addEventListener('pointerenter', use);

  // ─────────────── the pointer

  const rowAt = (e) => { const line = e.target.closest?.('.tree-row'); return line ? rows[Number(line.dataset.at)] : null; };
  const listY = (e) => e.clientY - list.getBoundingClientRect().top;
  const follow = (move, up) => {
    const end = (e) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); up(e); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };
  const startSweep = (e, row, column) => {
    const value = !columnValue(app.doc, row, column);
    const how = { deep: e.shiftKey, alone: e.ctrlKey };
    const set = (r) => { if (setColumn(app.doc, r, column, value, how)) app.touch(); draw(); };
    sweep = { done: new Set([row.key]) };
    set(row);
    follow((m) => {
      const other = rows[Math.floor(listY(m) / ROW_HEIGHT)];
      if (!other || how.alone || sweep.done.has(other.key)) return;
      sweep.done.add(other.key);
      set(other);
    }, () => { sweep = null; app.changed('Restriction Columns', true); });
  };
  let justDrawn = false;
  const startBox = (e, mode) => {
    const from = { x: e.clientX, y: listY(e) };
    const mark = h('div', { className: 'ol-box' });
    let drawn = false;
    const bounds = (m) => [Math.min(from.y, listY(m)), Math.max(from.y, listY(m))];
    follow((m) => {
      if (!drawn && Math.hypot(m.clientX - from.x, listY(m) - from.y) < 4) return;
      if (!drawn) { drawn = true; list.append(mark); }
      const [y0, y1] = bounds(m);
      const { left } = list.getBoundingClientRect();
      Object.assign(mark.style, { left: `${Math.min(from.x, m.clientX) - left}px`, width: `${Math.abs(m.clientX - from.x)}px`, top: `${y0}px`, height: `${y1 - y0}px` });
    }, (u) => {
      mark.remove();
      boxing = null;
      root.classList.remove('boxing');
      if (!drawn) return;
      // The click that follows is not one.
      justDrawn = true;
      setTimeout(() => { justDrawn = false; });
      const [y0, y1] = bounds(u);
      op('outliner.select_box', { mode, xmin: 0, xmax: 1, ymin: Math.floor(y0), ymax: Math.ceil(y1) });
    });
  };
  root.addEventListener('pointerdown', (e) => {
    use();
    if (e.button !== 0 || e.target.closest('input')) return;
    const row = rowAt(e);
    const cell = e.target.closest('[data-column]');
    if (cell && row) { e.preventDefault(); startSweep(e, row, cell.dataset.column); return; }
    const mode = e.ctrlKey ? 'SUB' : e.shiftKey ? 'ADD' : boxing?.mode ?? 'SET';
    if (boxing) { e.preventDefault(); startBox(e, mode); return; }
    if (!e.target.closest('.ol-grab, .twist, button, .ol-marks')) startBox(e, mode);
  });
  root.addEventListener('click', (e) => {
    if (justDrawn || e.target.closest('[data-column], input')) return;
    const row = rowAt(e);
    if (!row) { if (e.target === root || e.target === list) op('outliner.item_activate', { key: '', deselect_all: true }); return; }
    const holds = e.target.closest('[data-holds]');
    if (holds) { const key = `${holds.dataset.holds}:${row.id}`; state.open[row.key] = true; state.open[key] = true; scrollTo(key); return; }
    if (e.target.closest('.twist') && row.twist !== null) { op('outliner.item_openclose', { key: row.key, all: e.shiftKey }); return; }
    if (e.target.closest('[data-fake]')) { op('outliner.id_operation', { type: row.fake ? 'CLEAR_FAKE' : 'ADD_FAKE', keys: [row.key] }); return; }
    op('outliner.item_activate', { key: row.key, extend: e.ctrlKey, extend_range: e.shiftKey });
  });
  root.addEventListener('dblclick', (e) => {
    const row = rowAt(e);
    if (!row || e.target.closest('.twist, button, .ol-marks, input')) return;
    // On a collection's icon a double click takes all that is in it, elsewhere it renames.
    if (row.kind === 'collection' && e.target.closest('.ol-grab') && !e.target.closest('.tree-name')) { op('outliner.item_activate', { key: row.key, recurse: true }); return; }
    if (canRename(row)) { renaming = row.key; draw(); }
  });
  const openRowMenu = (x, y, row = null) => {
    const picked = rowsFor(app.ctx);
    const on = row ?? picked.find((r) => r.key === state.active) ?? picked[0] ?? null;
    openMenu(rowMenu(app, state, on, picked, { op, rename: (r) => { if (canRename(r)) { renaming = r.key; draw(); } } }), x, y);
  };
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    use();
    const row = rowAt(e);
    if (row && !rowSelected(app.doc, state, row)) op('outliner.item_activate', { key: row.key });
    openRowMenu(e.clientX, e.clientY, row);
  });
  root.addEventListener('pointermove', (e) => { pointerAt = { x: e.clientX, y: e.clientY }; });

  // ─────────────── dragging rows

  const MARKS = ['drop', 'drop-before', 'drop-after'];
  const clearDrop = () => { for (const x of list.querySelectorAll('.drop, .drop-before, .drop-after')) x.classList.remove(...MARKS); };
  const landing = (e) => {
    const line = e.target.closest?.('.tree-row');
    const row = line && rows[Number(line.dataset.at)];
    if (!row || !dragged) return null;
    const r = line.getBoundingClientRect();
    const part = (e.clientY - r.top) / r.height;
    const edge = row.kind === 'modifier' || row.kind === 'constraint' ? 0.5 : 0.25;
    const place = part < edge ? 'BEFORE' : part >= 1 - edge ? 'AFTER' : 'INTO';
    const action = dropAction(app.doc, dragged, row, { place, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
    return action && { line, action, place: row.kind === 'modifier' || row.kind === 'constraint' ? place : action[1].place ?? 'INTO' };
  };
  const COLLECTED = ['object', 'collection'];
  root.addEventListener('dragstart', (e) => {
    const row = rowAt(e);
    if (!row || row.root) { e.preventDefault(); return; }
    use();
    const alike = (r) => r.kind === row.kind || (COLLECTED.includes(row.kind) && COLLECTED.includes(r.kind));
    dragged = rowSelected(app.doc, state, row) ? rowsFor(app.ctx).filter((r) => alike(r) && !r.root) : [row];
    e.dataTransfer.setData('text/x-my3d-rows', JSON.stringify(dragged.map((r) => r.key)));
    e.dataTransfer.effectAllowed = 'all';
  });
  root.addEventListener('dragover', (e) => {
    if (!dragged) return;
    clearDrop();
    const { top, bottom } = root.getBoundingClientRect();
    if (e.clientY < top + 18) root.scrollTop -= 8; else if (e.clientY > bottom - 18) root.scrollTop += 8;
    const to = landing(e);
    if (!to) { app.status(''); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = to.action[1].link ? 'link' : 'move';
    to.line.classList.add(MARKS[['INTO', 'BEFORE', 'AFTER'].indexOf(to.place)]);
    app.status(`${t(...to.action[2])} · ${t('Shift: parent, Ctrl: link, Alt: keep transform', 'Shift: 부모, Ctrl: 연결, Alt: 트랜스폼 유지')}`);
  });
  root.addEventListener('dragleave', clearDrop);
  root.addEventListener('drop', (e) => {
    const to = landing(e);
    clearDrop();
    dragged = null;
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    op(to.action[0], to.action[1]);
  });
  root.addEventListener('dragend', () => { clearDrop(); dragged = null; app.status(''); app.invalidate(); });

  // ─────────────── header

  const setMode = (mode) => { state.mode = mode; state.active = ''; root.scrollTop = 0; app.invalidate(); };
  const setFilter = (key, value) => { state.filter[key] = value; app.invalidate(); };
  const modeItems = () => DISPLAY_MODES.map((m) => ({ label: t(MODE_NAMES[m][0], MODE_NAMES[m][1]), icon: MODE_NAMES[m][2], checked: state.mode === m, testid: `ol-mode-${m}`, onClick: () => setMode(m) }));
  const check = (key, en, ko, symbol, more = {}) => ({ label: t(en, ko), icon: symbol, checked: Boolean(state.filter[key]), testid: `ol-filter-${key}`, onClick: () => setFilter(key, !state.filter[key]), ...more });
  const flipColumn = (c) => setFilter('columns', state.filter.columns.includes(c) ? state.filter.columns.filter((x) => x !== c) : [...state.filter.columns, c]);
  const columnItems = () => COLUMNS.map((c) => ({ label: t(COLUMN_LOOK[c][2], COLUMN_LOOK[c][3]), icon: COLUMN_LOOK[c][0], checked: state.filter.columns.includes(c), testid: `ol-column-${c}`, onClick: () => flipColumn(c) }));
  const stateItems = () => [...OBJECT_STATES.map((s) => ({ label: enumName(s), icon: 'object', checked: state.filter.state === s, testid: `ol-state-${s}`, onClick: () => setFilter('state', s) })), null, check('invert', 'Invert', '뒤집기', 'refresh', { disabled: state.filter.state === 'ALL' })];
  const typeItems = () => [
    check('mesh', 'Meshes', '메시', 'mesh'), check('armature', 'Armatures', '아마추어', 'armature'), check('light', 'Lights', '조명', 'light'), check('camera', 'Cameras', '카메라', 'camera'),
    check('gpencil', 'Grease Pencil', '그리스 펜슬', 'gpencil'), check('empty', 'Empties', '엠프티', 'empty'), check('others', 'Others', '그 밖의 것', 'curve'),
  ];
  const kindItems = () => [{ label: t('All', '모두'), icon: 'data', checked: !state.filter.idType, onClick: () => setFilter('idType', '') }, null,
    ...getOp('outliner.id_remap').props[0].options.map((k) => ({ label: enumName(k), icon: 'data', checked: state.filter.idType === k, testid: `ol-kind-${k}`, onClick: () => setFilter('idType', k) }))];
  const filterItems = () => {
    const items = withColumns() ? [{ label: t('Restriction Toggles', '스위치 열'), icon: 'eye', testid: 'ol-columns', items: columnItems }, null] : [];
    items.push(check('sortAlpha', 'Sort Alphabetically', '이름 순으로', 'align'), check('syncSelect', 'Sync Selection', '선택 맞추기', 'select'), null, { heading: t('Search', '찾기') },
      check('completeMatches', 'Exact Match', '정확히 같은 이름만', 'search'), check('caseSensitive', 'Case Sensitive', '대소문자 구분', 'text'));
    if (state.mode === 'VIEW_LAYER' || state.mode === 'SCENES') {
      items.push(null, { heading: t('Filter', '거르기') }, check('collections', 'Collections', '컬렉션', 'collection'), check('objects', 'Objects', '오브젝트', 'object'), check('contents', 'Object Contents', '오브젝트 안의 것', 'data'), check('children', 'Object Children', '자식 오브젝트', 'parent'),
        { label: t('Objects by State', '상태로 거르기'), icon: 'eye', testid: 'ol-states', items: stateItems }, { label: t('Objects by Type', '종류로 거르기'), icon: 'object', testid: 'ol-types', items: typeItems });
    }
    if (state.mode === 'LIBRARIES' || state.mode === 'ORPHAN_DATA') items.push(null, { label: t('Only One Kind', '한 종류만'), icon: 'filter', testid: 'ol-kinds', items: kindItems });
    items.push(null, { label: t('Reset Filters', '필터 초기화'), icon: 'reset', testid: 'ol-filter-reset', onClick: () => { state.filter = structuredClone(FILTERS); app.invalidate(); } });
    return items;
  };
  const opItem = (id, props, label, symbol) => { const o = getOp(id); return { label: label ?? nameOf(o), icon: symbol ?? o.icon, shortcut: o.key, op: id, disabled: !app.canRun(id), onClick: () => op(id, props) }; };
  const viewItems = () => [
    { ...opItem('outliner.show_active', undefined, undefined, 'object'), shortcut: 'Numpad .' }, opItem('outliner.show_hierarchy', undefined, undefined, 'parent'), { ...opItem('outliner.show_one_level', { open: true }, t('Show One Level', '한 단계 펴기'), 'add'), shortcut: '+' }, { ...opItem('outliner.show_one_level', { open: false }, t('Hide One Level', '한 단계 접기'), 'remove'), shortcut: '-' },
    opItem('outliner.expanded_toggle'), null,
    { ...opItem('outliner.select_all', { action: 'SELECT' }, t('Select All', '모두 선택')), shortcut: undefined }, { ...opItem('outliner.select_all', { action: 'DESELECT' }, t('Select None', '선택 해제'), 'exclude'), shortcut: 'Alt+A' }, { ...opItem('outliner.select_all', { action: 'INVERT' }, t('Invert Selection', '선택 반전'), 'refresh'), shortcut: 'Ctrl+I' }, opItem('outliner.select_box'),
    ...(state.mode === 'DATA_API' ? [null, opItem('outliner.keyingset_add_selected'), opItem('outliner.keyingset_remove_selected'), opItem('outliner.drivers_add_selected'), opItem('outliner.drivers_delete_selected')] : []),
    null, opItem('outliner.orphans_purge'), ...(state.mode === 'ORPHAN_DATA' ? [] : [opItem('outliner.orphans_manage')]),
  ];

  let search = null;
  const headTools = (hdr) => {
    const menu = (testid, make, title, ...look) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid }, onClick: (e) => { use(); openMenuBelow(e.currentTarget, make()); } }, look);
    const modeButton = menu('ol-mode', modeItems, '');
    const filterButton = menu('ol-filters', filterItems, t('Filter', '필터'), icon('filter', 13));
    search = h('input', { className: 'text-field outliner-search', value: state.search, placeholder: t('Filter', '필터'), dataset: { testid: 'outliner-filter' }, onInput: (e) => { state.search = e.target.value; update(); },
      onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') { search.value = ''; state.search = ''; search.blur(); update(); } } });
    const tail = h('button', { type: 'button', className: 'hdr-btn', dataset: { testid: 'ol-add' }, onClick: () => op(state.mode === 'ORPHAN_DATA' ? 'outliner.orphans_purge' : 'outliner.collection_new') });
    hdr.append(modeButton, menu('ol-view', viewItems, t('View and Select', '보기와 선택'), icon('eye', 13)), h('span', { className: 'hdr-fill' }), search, filterButton, tail);
    let shown = null;
    buildHeader = () => {
      if (search.value !== state.search && root.ownerDocument.activeElement !== search) search.value = state.search;
      filterButton.classList.toggle('on', JSON.stringify(state.filter) !== JSON.stringify(FILTERS));
      if (shown === state.mode) return;
      shown = state.mode;
      const [en, ko, symbol] = MODE_NAMES[state.mode];
      const purge = state.mode === 'ORPHAN_DATA';
      modeButton.title = `${t('Display Mode', '표시 방식')}: ${t(en, ko)}`;
      modeButton.replaceChildren(icon(symbol, 13), icon('down', 8));
      tail.title = nameOf(getOp(purge ? 'outliner.orphans_purge' : 'outliner.collection_new'));
      tail.style.visibility = purge || state.mode === 'VIEW_LAYER' || state.mode === 'SCENES' ? '' : 'hidden';
      tail.replaceChildren(icon(purge ? 'delete' : 'collection', 14));
    };
    buildHeader();
  };

  const ARROWS = { ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT' };
  const KEYS = {
    f2: 'outliner.item_rename', a: ['outliner.select_all', { action: 'TOGGLE' }], 'A+a': ['outliner.select_all', { action: 'DESELECT' }], 'C+i': ['outliner.select_all', { action: 'INVERT' }], 'S+a': 'outliner.expanded_toggle',
    home: 'outliner.show_hierarchy', '.': 'outliner.show_active', b: 'outliner.select_box', x: 'outliner.delete', delete: 'outliner.delete', h: 'outliner.hide', 'A+h': 'outliner.unhide_all',
    c: 'outliner.collection_new', e: 'outliner.collection_exclude_set', 'A+e': 'outliner.collection_exclude_clear', 'C+c': 'outliner.id_copy', 'C+v': 'outliner.id_paste', k: 'outliner.keyingset_add_selected',
    'A+k': 'outliner.keyingset_remove_selected', 'C+f': 'outliner.start_filter', 'A+f': 'outliner.clear_filter', '+': ['outliner.show_one_level', { open: true }], '-': ['outliner.show_one_level', { open: false }],
    pageup: ['outliner.scroll_page', { up: true }], pagedown: ['outliner.scroll_page', { up: false }],
  };
  update();
  return {
    update,
    header: headTools,
    dispose() { if (app.ctx.outliner === state) for (const k of ['showOutlinerRow', 'renameRow', 'boxOutliner']) delete app.ctx[k]; root.remove(); },
    /** The arrow keys walk over the rows here, before they change the frame. */
    onArrow(e) {
      const direction = ARROWS[e.key];
      if (!direction || e.ctrlKey || e.altKey || renaming) return false;
      op('outliner.select_walk', { direction, extend: e.shiftKey && (direction === 'UP' || direction === 'DOWN'), toggle_all: e.shiftKey });
      scrollTo(state.active);
      return true;
    },
    onKey(e) {
      if (renaming) return false;
      use();
      if (e.key === 'Escape' && boxing) { boxing = null; root.classList.remove('boxing'); return true; }
      const bare = e.code === 'NumpadDecimal' ? '.' : e.key.toLowerCase();
      const what = KEYS[`${e.ctrlKey ? 'C+' : ''}${e.altKey ? 'A+' : ''}${e.shiftKey && bare !== '+' ? 'S+' : ''}${bare}`];
      if (!what) return false;
      const [id, props] = [what].flat();
      if (app.canRun(id)) op(id, props);
      return true;
    },
    api: {
      state, setMode, use, rows: () => rows, root, scrollTo,
      focusSearch: () => { search?.focus(); search?.select(); },
      page: (up) => { root.scrollTop += (up ? -1 : 1) * Math.max(ROW_HEIGHT, root.clientHeight - ROW_HEIGHT); },
      menu: () => { const r = root.getBoundingClientRect(); openRowMenu(pointerAt?.x ?? r.left + 40, pointerAt?.y ?? r.top + 20); },
    },
  };
}
