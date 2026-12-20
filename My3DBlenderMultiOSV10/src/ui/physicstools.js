// What the Properties editor and the menus offer around simulations: several caches for one, fluids baked piece by piece while one goes on working, the
// world of the rigid bodies, the surfaces of a painted canvas, named settings, the objects a particle system shows and the systems that share settings.
import { activeObject } from '../core/doc.js';
import { canvasSurfaces, encodeGreyPNG, paintSequence, surfaceName } from '../core/dynpaint.js';
import { bakeJob, bakeState, canBakePart, domainRange, partState, partsOf, settingsOfDomain } from '../core/fluidparts.js';
import { RIGID_SHAPES, defaultRigidWorld } from '../core/physics.js';
import { encodePNG } from '../core/paint.js';
import { activeIndex } from '../core/particleops.js';
import { systemsWith } from '../core/particleshare.js';
import { activeCacheOf, cachedOf, ensureCaches, isReckoned } from '../core/pointcaches.js';
import { loadPresets, userPresets } from '../core/physicspresets.js';
import { activeSurface, isOwnPreset, presetNames, presetNow } from '../core/simops.js';
import { askOp } from './askop.js';
import { cachePlaceRows } from './cachefiles.js';
import { h } from './dom.js';
import { enumName, t } from './i18n.js';
import { icon } from './icons.js';
import { hairBrush, saveSequence, toggle } from './physicsui.js';
import { showError } from './dialogs.js';
import { button, numField, panel, row, select, textField } from './widgets.js';

const PARTS = { data: ['Data', '데이터', 'data'], noise: ['Noise', '노이즈', 'mod-displace'], mesh: ['Mesh', '메시', 'mesh'], particles: ['Particles', '입자', 'particles'], guides: ['Guides', '가이드', 'curve-path'] };
const note = (text, testid) => h('div', { className: 'note-line', dataset: testid ? { testid } : undefined }, text);
const small = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, style: { opacity: disabled ? 0.35 : 1 }, dataset: { testid }, onClick }, icon(name, 12));
const slots = (testid, list) => (list.length ? h('div', { className: 'slot-list', dataset: { testid } }, list) : null);
const slot = (testid, on, onClick, ...inside) => h('div', { className: `slot${on ? ' on' : ''}`, dataset: { testid }, onClick }, ...inside);
/** Controls side by side in one row, never below each other. */
const line = (...inside) => h('span', { className: 'btn-row', style: { flexWrap: 'nowrap' } }, ...inside);
const name = (text) => h('span', { className: 'name' }, text);

// ─────────────── menus

/** The rows of rigid bodies and particle systems in the Object menu. */
export function createPhysicsMenus(app, opItem) {
  const item = (id, props, label, opts = {}) => ({ ...opItem(id, props, label, opts), testid: `${id}${props ? `-${Object.values(props).join('-')}` : ''}`, ...(opts.onClick ? { onClick: opts.onClick } : {}) });
  const rigid = () => [
    item('rigidbody.objects_add', { type: 'ACTIVE' }, t('Make All Selected Active', '선택한 것 모두 활성으로'), { icon: 'physics' }), item('rigidbody.objects_add', { type: 'PASSIVE' }, t('Make All Selected Passive', '선택한 것 모두 수동으로'), { icon: 'lock' }), item('rigidbody.objects_remove', undefined, t('Remove from All Selected', '선택한 것 모두에서 제거'), { icon: 'remove' }), null,
    { label: t('Change Shape', '모양 바꾸기'), icon: 'mesh', items: RIGID_SHAPES.map((type) => item('rigidbody.shape_change', { type }, enumName(type))) },
    item('rigidbody.mass_calculate', undefined, t('Calculate Mass...', '질량 계산...'), { icon: 'weight', onClick: () => askOp(app, 'rigidbody.mass_calculate') }), item('rigidbody.object_settings_copy', undefined, t('Copy Settings from Active', '활성 오브젝트의 설정 복사')), null,
    item('rigidbody.bake_to_keyframes', undefined, undefined, { icon: 'keyframe' }), item('rigidbody.world_add'), item('rigidbody.world_remove'),
  ];
  const systems = () => {
    const obj = activeObject(app.doc);
    if (!obj?.particles?.length) return [];
    const hair = obj.particles.some((s) => s.kind === 'HAIR');
    return [{ label: t('Particle Systems', '파티클 시스템'), icon: 'particles', testid: 'menu-particle-systems', items: [
      item('particle.copy_particle_systems', undefined, t('Copy to Selected Objects', '선택한 오브젝트로 복사'), { icon: 'copy' }), item('particle.copy_particle_systems', { use_active: true, remove_target_particles: false }, t('Add the Active One to Selected Objects', '활성 시스템만 선택한 오브젝트에 추가'), { icon: 'add' }),
      item('particle.duplicate_particle_system', undefined, t('Duplicate', '복제')), item('particle.duplicate_particle_system', { use_duplicate_settings: true }, t('Duplicate with Its Own Settings', '설정까지 따로 복제')),
      ...(hair ? [null, item('particle.disconnect_hair', { all: true }, t('Disconnect All Hair', '모든 헤어 떼어 내기')), item('particle.connect_hair', { all: true }, t('Connect All Hair', '모든 헤어 다시 붙이기')), item('particle.particle_edit_toggle', undefined, undefined, { icon: 'hair' })] : []),
    ] }];
  };
  return { rigid, systems };
}

// ─────────────── panels

/** `ui`: the field makers of the Properties editor; `weights`: the panel of field weights. */
export function createPhysicsTools(app, ui, weights) {
  const { num, chk } = ui;
  const collections = () => [['', t('(none)', '(없음)')], ...app.doc.collections.filter((c) => c.id !== 'col_root').map((c) => [c.id, c.name])];

  /** The caches of one simulation: a list, the frames of the one in use, and what can be done with it. */
  const caches = (id, obj, kind, index = 0) => {
    const entry = cachedOf(app.doc, obj).find((e) => e.kind === kind && e.index === index);
    if (!entry) return null;
    const list = entry.holder?.caches ?? [];
    const at = Math.min(entry.holder?.activeCache ?? 0, Math.max(0, list.length - 1));
    // One that was never asked for is the scene's own.
    const now = activeCacheOf(entry) ?? { name: 'Cache', start: app.doc.frameStart, end: app.doc.frameEnd, baked: isReckoned(entry), data: null };
    const run = (op, props) => () => app.op(`ptcache.${op}`, { ...props, kind, index });
    const field = (key, label) => row(label, numField({ value: now[key], int: true, step: 1, testid: `${id}-cache-${key}`, onChange: (v, final) => { if (final) { Object.assign(ensureCaches(entry)[at], { [key]: v, data: null }); app.changed(label, true); } } }));
    const shown = list.length ? list : [now];
    return panel(`${id}-cache`, t('Cache', '캐시'), [
      slots(`${id}-caches`, shown.map((c, i) => slot(`${id}-cache-${i}`, i === at, () => { if (i !== at) run('activate', { to: i })(); }, icon(c.baked ? 'lock' : 'data', 12), name(c.name), h('small', null, `${c.start}–${c.end}`)))),
      row(t('Name', '이름'), textField({ value: now.name, testid: `${id}-cache-name`, onChange: (v) => { ensureCaches(entry)[at].name = v || 'Cache'; app.changed(t('Cache Name', '캐시 이름'), true); } })),
      ...(now.baked ? [] : [field('start', t('Start', '시작')), field('end', t('End', '끝'))]),
      note(now.baked ? t('Baked. Its frames cannot change until it is freed.', '베이크됨. 해제하기 전에는 프레임을 바꿀 수 없습니다.') : now.data ? t('Calculated, but dropped when a setting changes.', '계산했지만 설정을 바꾸면 사라집니다.') : t('Nothing is calculated yet.', '아직 계산한 것이 없습니다.'), `${id}-cache-state`),
      now.baked ? button(t('Free Bake', '베이크 해제'), run('free_bake'), { icon: 'unlock', className: 'block', testid: `${id}-cache-free` }) : button(t('Bake', '베이크'), run('bake', { bake: true }), { icon: 'physics', className: 'block', testid: `${id}-cache-bake` }),
      ...cachePlaceRows(app, `${id}-cache`, now, (key, v) => { ensureCaches(entry)[at][key] = v; app.changed(t('Cache Place', '캐시 위치'), true); }, (x) => x.id && x.id === now.data),
      button(t('Calculate to Frame', '지금 프레임까지 계산'), run('bake', { bake: false }), { icon: 'next', className: 'block', disabled: now.baked, testid: `${id}-cache-to-frame` }),
      button(t('Current Cache to Bake', '계산한 것을 베이크로'), run('bake_from_cache'), { icon: 'lock', className: 'block', disabled: now.baked || !now.data, testid: `${id}-cache-keep` }),
    ], { icon: 'data', closed: true, actions: [small('add', t('Add New Cache', '새 캐시 추가'), `${id}-cache-add`, run('add')), small('remove', t('Delete Current Cache', '지금 캐시 삭제'), `${id}-cache-remove`, run('remove'), list.length < 2)] });
  };

  /** The frames of a fluid domain and the bake of its pieces. */
  const fluidCache = (obj) => {
    const s = settingsOfDomain(obj); const range = domainRange(app.doc, obj); const modular = s.cacheType === 'MODULAR'; const running = bakeState.running?.obj === obj ? bakeState.running : null; const busy = Boolean(bakeState.running);
    const bake = (id) => () => app.op(`fluid.${id}`, { live: true });
    const frame = (key, label) => row(label, numField({ value: key === 'cacheStart' ? range.start : range.end, int: true, step: 1, testid: `fluid-${key}`, onChange: (v, final) => { if (final) { s[key] = v; app.changed(label, true); } } }));
    const states = { NONE: t('empty', '비어 있음'), PAUSED: t('stopped', '멈춤'), DONE: t('baked', '베이크됨') };
    const parts = partsOf(obj);
    const word = (part) => (partState(obj, part) === 'PAUSED' ? t('Go On', '이어서') : t('Bake', '베이크'));
    const share = running ? (running.frame - running.start + 1) / Math.max(1, running.end - running.start + 1) : 0;
    return panel('ph-fluid-cache', t('Cache', '캐시'), [
      row(t('Type', '종류'), select({ value: modular ? 'MODULAR' : 'ALL', options: [['ALL', t('All at once', '한꺼번에')], ['MODULAR', t('Piece by piece', '부분마다')]], testid: 'fluid-cacheType', onChange: (v) => { s.cacheType = v; app.changed(t('Cache Type', '캐시 종류'), true); } })),
      frame('cacheStart', t('Start', '시작')), frame('cacheEnd', t('End', '끝')),
      ...(running ? [
        note(`${t(...(PARTS[running.part] ?? PARTS.data))} ${running.frame ?? range.start} / ${running.end ?? range.end}`, 'fluid-progress'), h('div', { className: 'progress-track' }, h('div', { className: 'progress-fill', style: { width: `${Math.round(share * 100)}%` } })),
        button(t('Pause', '멈추기'), () => app.op('fluid.pause_bake'), { icon: 'pause', className: 'block', testid: 'fluid-pause' }),
      ] : modular ? parts.flatMap((part) => [
        row(t(PARTS[part][0], PARTS[part][1]), line(
          partState(obj, part) === 'DONE' ? button(states.DONE, null, { icon: 'check', disabled: true, testid: `fluid-state-${part}` }) : button(word(part), bake(`bake_${part}`), { icon: PARTS[part][2], disabled: busy || !canBakePart(obj, part), testid: `fluid-bake-${part}` }),
          small('delete', t(`Free ${PARTS[part][0]}`, `${PARTS[part][1]} 지우기`), `fluid-free-${part}`, () => app.op(`fluid.free_${part}`), !app.canRun(`fluid.free_${part}`)))),
      ]) : [
        button(parts.some((p) => partState(obj, p) === 'PAUSED') ? t('Go On Baking All', '모두 이어서 베이크') : t('Bake All', '모두 베이크'), bake('bake_all'), { icon: 'physics', className: 'block primary', disabled: !app.canRun('fluid.bake_all'), testid: 'fluid-bake-all' }),
        button(t('Free All', '모두 지우기'), () => app.op('fluid.free_all'), { icon: 'delete', className: 'block', disabled: !app.canRun('fluid.free_all'), testid: 'fluid-free-all' }),
      ]),
      ...(running ? [] : cachePlaceRows(app, 'fluid-cache', { target: s.cacheTarget, directory: s.cacheDirectory }, (key, v) => { s[key === 'target' ? 'cacheTarget' : 'cacheDirectory'] = v; app.changed(t('Cache Place', '캐시 위치'), true); }, (x) => x.obj === obj.id && (x.kind === 'FLUID' || x.kind === 'GUIDES'))),
      modular && !running ? note(t('Data comes first; the other pieces are made from it.', '데이터가 먼저이고, 나머지는 거기에서 만듭니다.')) : null,
    ], { icon: 'data' });
  };
  const bakedText = (obj) => (partState(obj, 'data') === 'PAUSED' ? t('Baked part of the way', '일부만 베이크됨') : t('Baked', '베이크됨'));
  const liquidMesh = (s) => [num(s, 'meshDetail', t('Mesh Cell', '메시 칸 크기'), { step: 0.05, min: 0.2, max: 2, def: 0.75 }), num(s, 'meshRadius', t('Particle Radius', '입자 반지름'), { step: 0.1, min: 0.5, max: 4, def: 1.5 })];

  /** The world the rigid bodies of the scene fall in. */
  const rigidWorld = (id = 'ph') => {
    const { doc } = app;
    const any = doc.objects.find((o) => o.rigidBody);
    if (doc.rigidWorld === null) return panel(`${id}-rigid-world`, t('Rigid Body World', '강체 월드'), [note(t('There is none: bodies do not fall.', '월드가 없어서 강체가 움직이지 않습니다.')), button(t('Add Rigid Body World', '강체 월드 추가'), () => app.op('rigidbody.world_add'), { icon: 'world', className: 'block', testid: `${id}-rigid-world-add` })], { icon: 'world' });
    // A scene that never set one shows what it does, and gets one of its own when something is changed.
    const own = doc.rigidWorld; const target = own ?? new Proxy({ ...defaultRigidWorld(), substeps: 20 }, { set(o, key, v) { o[key] = v; doc.rigidWorld = o; return true; } });
    const pick = (key, label) => row(label, select({ value: target[key] ?? '', options: collections(), testid: `rigid-world-${key}`, onChange: (v) => { target[key] = v || null; app.changed(label, true); } }));
    return panel(`${id}-rigid-world`, t('Rigid Body World', '강체 월드'), [
      chk(target, 'enabled', t('Simulate', '시뮬레이션')), num(target, 'timeScale', t('Speed', '속도'), { step: 0.1, min: 0, max: 100 }), num(target, 'substeps', t('Steps per Frame', '프레임마다 단계'), { int: true, step: 1, min: 1, max: 1000 }), num(target, 'iterations', t('Solver Iterations', '풀이 반복'), { int: true, step: 1, min: 1, max: 1000 }),
      chk(target, 'splitImpulse', t('Split Impulse', '충격 나누기')), pick('collection', t('Collection', '컬렉션')), pick('constraints', t('Constraints', '제약')),
      own ? weights(`${id}-rigid-world`, own) : null, any ? caches(`${id}-rigid-world`, any, 'RIGID_BODY') : null,
      button(t('Remove Rigid Body World', '강체 월드 제거'), () => app.op('rigidbody.world_remove'), { icon: 'delete', className: 'block', disabled: !app.canRun('rigidbody.world_remove'), testid: `${id}-rigid-world-remove` }),
    ], { icon: 'world', closed: true });
  };
  const rigidTools = () => {
    const op = (id, label, sign, fn) => button(label, fn ?? (() => app.op(`rigidbody.${id}`)), { icon: sign, className: 'block', disabled: !app.canRun(`rigidbody.${id}`), testid: `rigid-${id}` });
    return [op('mass_calculate', t('Calculate Mass...', '질량 계산...'), 'weight', () => askOp(app, 'rigidbody.mass_calculate')), op('object_settings_copy', t('Copy Settings to Selected', '선택한 것에 설정 복사'), 'copy')];
  };

  /** The surfaces of a canvas. */
  const surfaces = (obj) => {
    const list = canvasSurfaces(obj); const at = activeSurface(obj); const s = list[at];
    const kinds = { PAINT: t('Paint', '페인트'), WEIGHT: t('Weight', '웨이트'), WAVE: t('Waves', '파동') };
    return panel('ph-paint-surfaces', t('Canvas Surfaces', '캔버스 표면'), [
      slots('paint-surfaces', list.map((x, i) => slot(`paint-surface-${i}`, i === at, () => { if (i !== at) { obj.dynamicPaint.activeSurface = i; app.changed(t('Surface', '표면'), true); } }, icon('surface', 12), name(surfaceName(x, i)), h('small', null, kinds[x.surface ?? 'PAINT']),
        small(x.off ? 'eye-off' : 'eye', t('Use', '사용'), `paint-surface-use-${i}`, (e) => { e.stopPropagation(); if (x.off) delete x.off; else x.off = true; app.changed(t('Use Surface', '표면 사용'), true); })))),
      s ? row(t('Name', '이름'), textField({ value: surfaceName(s, at), testid: 'paint-surface-name', onChange: (v) => { s.name = v || 'Surface'; app.changed(t('Surface Name', '표면 이름'), true); } })) : note(t('No surface: nothing is painted.', '표면이 없어서 칠해지지 않습니다.')),
    ], { icon: 'surface', actions: [small('add', t('Add Surface Slot', '표면 추가'), 'paint-surface-add', () => app.op('dpaint.surface_slot_add')), small('remove', t('Remove Surface Slot', '표면 제거'), 'paint-surface-remove', () => app.op('dpaint.surface_slot_remove'), !s)] });
  };
  /** The layers of the mesh that a surface writes to, each with a button that makes or takes away the layer. */
  const paintOutputs = (obj) => {
    const at = activeSurface(obj); const s = canvasSurfaces(obj)[at];
    if (!s || s.surface === 'WAVE') return null;
    const tail = at ? `.${String(at).padStart(3, '0')}` : '';
    const one = (key, output, label, def, there) => row(label, line( textField({ value: s[key] ?? def, testid: `paint-${key}`, onChange: (v) => { s[key] = v || def; app.changed(label, true); } }),
      small(there(s[key] ?? def) ? 'remove' : 'add', there(s[key] ?? def) ? t('Remove this layer from the mesh', '메시에서 이 레이어 제거') : t('Add this layer to the mesh', '메시에 이 레이어 추가'), `paint-output-${output}`, () => app.op('dpaint.output_toggle', { output }))));
    if (s.surface === 'WEIGHT') return one('outputGroup', 'A', t('Output Group', '출력 그룹'), `dp_weight${tail}`, (id) => (obj.data.vgroups ?? []).some((g) => g.name === id));
    return panel('ph-paint-outputs', t('Output', '출력'), [one('outputA', 'A', t('Paint Layer', '페인트 레이어'), `dp_paintmap${tail}`, (id) => Boolean(obj.data.attributes?.[id])), one('outputB', 'B', t('Wet Layer', '젖음 레이어'), `dp_wetmap${tail}`, (id) => Boolean(obj.data.attributes?.[id])), note(t('A color attribute with this name gets the paint.', '이 이름의 색 속성에 칠이 담깁니다.'))], { icon: 'attribute' });
  };

  /** A row to choose, keep and take away named settings. */
  const presets = (kind, holder, system = 0) => {
    const now = presetNow(kind, holder) ?? ''; const id = kind === 'hair_dynamics' ? 'particle.hair_dynamics_preset' : `${kind}.preset`;
    const KO = { Cotton: '면', Denim: '데님', Leather: '가죽', Rubber: '고무', Silk: '실크', Honey: '꿀', Oil: '기름', Water: '물', Default: '기본' };
    return row(t('Preset', '프리셋'), line(
      select({ value: now, options: [...(now ? [] : [['', t('(own settings)', '(직접 설정)')]]), ...presetNames(kind).map((n) => [n, isOwnPreset(kind, n) ? n : t(n, KO[n] ?? n)])], testid: `preset-${kind}`, onChange: (v) => { if (v) app.op(`${id}_apply`, { name: v, system }); } }),
      small('add', t('Keep These Settings...', '이 설정 저장...'), `preset-add-${kind}`, () => askOp(app, `${id}_add`, { height: 160, values: { name: '', system }, after: () => app.invalidate() })),
      small('remove', t('Remove This Preset', '이 프리셋 제거'), `preset-remove-${kind}`, () => { app.op(`${id}_add`, { remove_active: true, system }); app.invalidate(); }, !now || !isOwnPreset(kind, now))));
  };

  // ── particle systems
  const instances = (p, system) => {
    if (p.renderAs !== 'COLLECTION' || p.wholeCollection || !p.instanceCollection) return [];
    const list = p.instanceCounts ?? []; const at = Math.min(p.activeInstance ?? 0, Math.max(0, list.length - 1)); const run = (id) => () => app.op(`particle.dupliob_${id}`, { system });
    return [toggle({ value: Boolean(p.useCount), label: t('Use Counts', '개수 지정'), testid: `instance-use-count-${system}`, onChange: (v) => { p.useCount = v; if (v && !p.instanceCounts) app.op('particle.dupliob_refresh', { system }); else app.changed(t('Use Counts', '개수 지정'), true); } }),
      ...(p.useCount ? [
        slots(`instance-list-${system}`, list.map((x, i) => slot(`instance-${system}-${i}`, i === at, () => { if (i !== at) { p.activeInstance = i; app.changed(t('Instance Object', '복제할 오브젝트'), true); } }, icon('object', 12), name(app.doc.objects.find((o) => o.id === x.object)?.name ?? t('(gone)', '(없음)')), h('small', null, `× ${x.count}`)))),
        list[at] ? row(t('Count', '개수'), numField({ value: list[at].count, int: true, step: 1, min: 0, max: 32767, testid: `instance-count-${system}`, onChange: (v, final) => { p.instanceCounts = list.map((x, i) => (i === at ? { ...x, count: v } : x)); app.changed(t('Count', '개수'), final); } })) : note(t('The collection has nothing to show.', '컬렉션에 보여 줄 것이 없습니다.')),
        h('div', { className: 'btn-row' }, small('refresh', t('Refresh', '새로 고침'), `instance-refresh-${system}`, run('refresh')), small('duplicate', t('Copy', '복사'), `instance-copy-${system}`, run('copy'), !list[at]), small('remove', t('Remove', '제거'), `instance-remove-${system}`, run('remove'), !list[at]),
          small('up', t('Move up', '위로'), `instance-up-${system}`, run('move_up'), at === 0), small('down', t('Move down', '아래로'), `instance-down-${system}`, run('move_down'), at >= list.length - 1)),
      ] : [])];
  };
  /** Buttons that move and remove one of the things a system flies to. */
  const targetButtons = (system, index, count, testid) => [small('up', t('Move up', '위로'), `${testid}-up-${index}`, () => app.op('particle.target_move_up', { system, index }), index === 0), small('down', t('Move down', '아래로'), `${testid}-down-${index}`, () => app.op('particle.target_move_down', { system, index }), index === count - 1), small('close', t('Remove', '제거'), `${testid}-remove-${index}`, () => app.op('particle.target_remove', { system, index }))];
  const systemActions = (obj, index) => [
    obj.particles.length > 1 ? h('button', { type: 'button', className: 'icon-btn', title: t('Active System', '활성 시스템'), style: { opacity: activeIndex(obj) === index ? 1 : 0.35 }, dataset: { testid: `ps-active-${index}` }, onClick: () => { obj.activeSystem = index; app.changed(t('Active System', '활성 시스템'), true); } }, icon('check', 12)) : null,
    small('duplicate', t('Duplicate', '복제'), `ps-duplicate-${index}`, () => app.op('particle.duplicate_particle_system', { system: index }), !app.canRun('particle.duplicate_particle_system')),
  ];
  const sharing = (p, index) => { const n = systemsWith(app.doc, p).length; return n < 2 ? [] : [note(t(`These settings are shared by ${n} systems.`, `이 설정을 시스템 ${n}개가 함께 씁니다.`), `ps-shared-${index}`), button(t('Settings of Its Own', '설정 따로 쓰기'), () => app.op('particle.new', { system: index }), { icon: 'unlink', className: 'block', testid: `ps-own-${index}` })]; };
  const hairLink = (p, index) => [p.hair?.loose
    ? button(t('Connect Hair', '헤어 다시 붙이기'), () => app.op('particle.connect_hair', { system: index }), { icon: 'link', className: 'block', disabled: !app.canRun('particle.connect_hair'), testid: `hair-connect-${index}` })
    : button(t('Disconnect Hair', '헤어 떼어 내기'), () => app.op('particle.disconnect_hair', { system: index }), { icon: 'seq-unlink', className: 'block', disabled: !app.canRun('particle.disconnect_hair'), testid: `hair-disconnect-${index}` })];

  return { caches, fluidCache, bakedText, liquidMesh, rigidWorld, rigidTools, surfaces, paintOutputs, presets, instances, targetButtons, systemActions, sharing, hairLink };
}

// ─────────────── what the operators ask of the window

export function connectPhysics(app) {
  Object.defineProperty(app, 'hairWeight', { get: () => hairBrush.weight, configurable: true });
  loadPresets(app.settings.physicsPresets);
  userPresets.save = () => { app.settings.physicsPresets = { cloth: userPresets.cloth, fluid: userPresets.fluid, hair_dynamics: userPresets.hair_dynamics }; app.saveSettings?.(); };

  /** Bakes pieces of a fluid a few frames at a time, so that everything else can go on; `fluid.pause_bake` stops it. */
  app.startFluidBake = (obj, parts) => {
    const { doc } = app; const job = bakeJob(doc, obj, parts); const run = { obj, part: parts[0], frame: domainRange(doc, obj).start, ...domainRange(doc, obj), paused: false };
    bakeState.running = run;
    const finish = (text) => { if (bakeState.running === run) bakeState.running = null; app.status(text); app.log(text, 'report'); app.touch(); };
    const tick = () => {
      if (app.doc !== doc || !doc.objects.includes(obj)) { job.pause(); finish(t('The bake stopped: the scene changed', '장면이 바뀌어 베이크를 멈췄습니다')); return; }
      if (run.paused) { job.pause(); finish(t('The bake is paused', '베이크를 멈췄습니다')); return; }
      let step = null;
      try { const until = performance.now() + 60; do { step = job.next(); if (step) Object.assign(run, step); } while (step && performance.now() < until); } catch (error) { job.pause(); if (bakeState.running === run) bakeState.running = null; showError(t('The bake failed', '베이크에 실패했습니다'), error?.message ?? error); app.invalidate(); return; }
      if (!step) { finish(t('Baked', '베이크했습니다')); return; }
      app.touch(); setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  };
  /** The pictures of one surface of a canvas, to where the user says. */
  app.savePaintImages = (obj, index) => {
    const files = paintSequence(obj, index).map((f) => ({ name: f.name, bytes: f.image.grey16 ? encodeGreyPNG(f.image) : encodePNG(f.image) }));
    if (!files.length) { app.status(t('This surface makes no pictures: it needs UVs and paint or waves', '이 표면에서는 이미지가 나오지 않습니다. UV와 페인트나 파동이 필요합니다'), true); return; }
    saveSequence(files, `${obj.name}_paint`).then((target) => { if (target) app.status(t(`Saved ${files.length} files: ${target}`, `파일 ${files.length}개 저장: ${target}`)); }).catch((error) => showError(t('Could not save the files', '파일을 저장할 수 없습니다'), error?.message ?? error));
  };
}
