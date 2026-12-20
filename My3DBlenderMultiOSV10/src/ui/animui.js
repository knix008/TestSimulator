// What animation needs of the window: the operators that move an editor's view, the menus of keying sets, sound picked for a curve, and motion files.
import { animRows, curveMeta, nlaRows, refOf, selectCurve, shownCurves, targetOf, tidyMeta } from '../core/animchannels.js';
import { BVH_EXPORT, BVH_IMPORT, exportBVH, exportSettings, importBVH, importSettings } from '../core/bvhmotion.js';
import { activeObject } from '../core/doc.js';
import { KEYING_SETS, inPose, keyingSetScript, ownSet, partsOf } from '../core/keying.js';
import { propertyOf } from '../core/keyingops.js';
import { register } from '../core/ops.js';
import { bool, text } from '../core/opprops.js';
import { soundLoudness } from '../core/soundcurve.js';
import { isTauri, openTextFile, readTextFile, saveTextFile } from '../platform/native.js';
import { askOp } from './askop.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { openMenu } from './menus.js';
import { forgetSounds, soundOf } from './sound.js';
import { SOUNDS, pickFiles } from './stripuiops.js';
import { button, panel, row, select, textField, toggle } from './widgets.js';

const hidden = (name, def = null) => ({ name, type: 'any', def, hidden: true });
const GROUPINGS = ['KEYINGSET', 'NAMED', 'NONE'];

export function registerAnimUi(app, { fail }) {
  const { ctx } = app;
  const pointer = { x: 200, y: 120 };
  window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });

  // ─────────────── the views
  const KINDS = { action: ['dopesheet', 'timeline'], graph: ['graph'], nla: ['nla'] };
  const AREAS = { DOPESHEET: 'action', GRAPH: 'graph', NLA: 'nla' };
  /** The editor meant: the one used last, or any that is open. */
  const editor = (area) => { const open = KINDS[area].flatMap((k) => app.editorsOf(k)); return (open.find((e) => e.api === app.lastAnim?.[area]) ?? open[0])?.api ?? null; };
  for (const area of ['action', 'graph', 'nla']) {
    const view = (id, e, k, name, go) => register({ id: `${area}.${id}`, en: e, ko: k, icon: name, undo: false, poll: () => Boolean(editor(area)), props: area === 'graph' && id !== 'view_frame' ? [bool('include_handles', 'Include Handles', '핸들까지 넣기', true)] : [], exec: (c, p) => (go(editor(area).view, p) === false ? 'CANCELLED' : undefined) });
    view('view_all', 'Frame All', '전체 맞춤', 'fullscreen', (v, p) => v.all(p));
    view('view_selected', 'Frame Selected', '선택 맞춤', 'tool-select', (v, p) => v.selected(p));
    view('view_frame', 'Go to Current Frame', '현재 프레임으로', 'ed-timeline', (v) => v.frame());
  }
  const anyEditor = (area) => editor(AREAS[area] ?? 'action') ?? editor('graph') ?? editor('action') ?? editor('nla');
  register({ id: 'anim.scene_range_frame', en: 'Frame Scene/Preview Range', ko: '장면·미리보기 범위에 맞추기', icon: 'seq-range', undo: false, poll: () => Boolean(anyEditor('DOPESHEET')), exec: () => { for (const a of ['action', 'graph', 'nla']) editor(a)?.view.range(); } });
  const FRAME = [bool('include_handles', 'Include Handles', '핸들까지 넣기', true), bool('use_preview_range', 'Use Preview Range', '미리보기 범위만', true)];
  const rows = (area) => (area === 'NLA' ? nlaRows(ctx.doc) : animRows(ctx.doc, { graph: area === 'GRAPH' }));
  const show = (area, list, p) => { const e = editor(AREAS[area] ?? 'action'); return e && list.length && e.view.channels(list, p) ? undefined : 'CANCELLED'; };
  register({ id: 'anim.channels_view_selected', en: 'Frame Selected Channels', ko: '선택한 채널 맞춤', icon: 'tool-select', undo: false, poll: () => Boolean(anyEditor('DOPESHEET')), props: [...FRAME, hidden('area', 'DOPESHEET')], exec: (c, p) => show(p.area, rows(p.area).filter((r) => r.sel), p) });
  register({ id: 'anim.channel_view_pick', en: 'Frame Channel', ko: '이 채널 맞춤', icon: 'fullscreen', undo: false, poll: () => Boolean(anyEditor('DOPESHEET')), props: [...FRAME, hidden('row', 0), hidden('area', 'DOPESHEET')], exec: (c, p) => show(p.area, [rows(p.area)[p.row]].filter(Boolean), p) });
  register({
    id: 'anim.view_curve_in_graph_editor', en: 'View in Graph Editor', ko: '그래프 에디터에서 보기', icon: 'ed-graph', undo: false, poll: () => Boolean(ctx.hoverProperty || activeObject(ctx.doc)),
    props: [bool('all', 'Show All', '모든 성분'), bool('isolate', 'Isolate', '이 커브만 보기'), hidden('ref'), hidden('path')],
    exec: (c, p) => {
      const at = propertyOf(ctx, p);
      const stem = at?.path.replace(/\.\d+$/, '');
      const paths = at ? (p.all ? partsOf(at.target, stem) : [at.path]).filter((path) => at.target.anim?.fcurves?.[path]) : [];
      if (!paths.length) throw new Error(t('This property is not animated', '이 속성에는 애니메이션이 없습니다'));
      const graph = editor('graph');
      if (!graph) throw new Error(t('Open a Graph Editor first', '먼저 그래프 에디터를 여세요'));
      const { doc } = ctx;
      for (const c2 of shownCurves({ ...doc, animView: { ...doc.animView, hidden: true } }, true)) {
        const mine = c2.target === at.target && paths.includes(c2.path);
        selectCurve(c2.target.anim, c2.path, mine);
        if (mine) { if (c2.target.anim.meta?.[c2.path]?.hide) { delete c2.target.anim.meta[c2.path].hide; tidyMeta(c2.target.anim, c2.path); } } else if (p.isolate) curveMeta(c2.target.anim, c2.path).hide = true;
      }
      doc.animActive = { ref: refOf(doc, at.target), path: paths[0] };
      if (graph.state.mode === 'DRIVERS') graph.setMode('FCURVES');
      graph.view.channels(shownCurves(doc, true).filter((x) => x.target === at.target && paths.includes(x.path)));
      return undefined;
    },
  });

  // ─────────────── keying sets
  register({
    id: 'anim.keying_set_export', en: 'Export Keying Set...', ko: '키잉 세트 내보내기...', icon: 'export', undo: false, poll: () => Boolean(ownSet(ctx.doc)), props: [text('filepath', 'File', '파일')].map((x) => ({ ...x, hidden: true })),
    exec: (c, p) => {
      const set = ownSet(ctx.doc);
      saveTextFile(`${set.idName || 'keyingset'}.py`, keyingSetScript(ctx.doc, set), [{ name: 'Python', extensions: ['py'] }], p.filepath || null).then((path) => { if (path) app.status(`${t('Exported', '내보냄')}: ${path}`); }).catch(fail(t('Could not save the keying set', '키잉 세트를 저장할 수 없습니다')));
    },
  });
  const sets = (go) => {
    const { doc } = ctx;
    const pose = inPose(doc);
    const item = (id, label) => ({ label, icon: 'key', checked: doc.activeKeyingSet === id, testid: `keying-pick-${id}`, onClick: () => go(id) });
    return [...(doc.keyingSets ?? []).map((s) => item(s.id, s.name)), ...(doc.keyingSets?.length ? [null] : []), ...Object.entries(KEYING_SETS).filter(([, s]) => (pose ? !s.objects : !s.bones)).map(([id, s]) => item(id, t(s.en, s.ko)))];
  };
  ctx.askKeyingSet = () => { setTimeout(() => app.status('')); openMenu([{ heading: t('Insert Keyframe', '키프레임 삽입') }, ...sets((id) => app.op('anim.keyframe_insert_by_name', { type: id }))], pointer.x, pointer.y); };
  app.askActiveKeyingSet = () => openMenu([{ heading: t('Active Keying Set', '활성 키잉 세트') }, { label: t('None', '없음'), icon: 'key', checked: !ctx.doc.activeKeyingSet, testid: 'keying-pick-none', onClick: () => app.op('anim.keying_set_active_set', { type: 'DEFAULT' }) }, ...sets((id) => app.op('anim.keying_set_active_set', { type: id }))], pointer.x, pointer.y);

  // ─────────────── what the core asks of the window
  ctx.focusChannelFilter = () => { (app.lastAnim?.last ?? anyEditor('DOPESHEET'))?.focusFilter?.(); };
  ctx.nlaRowsShown = () => nlaRows(ctx.doc);
  ctx.editDriver = ({ home, index }) => {
    ctx.doc.animActive = { ref: refOf(ctx.doc, home), driver: index };
    const graph = editor('graph');
    if (graph) graph.setMode('DRIVERS'); else app.status(t('Open a Graph Editor and choose Drivers to change its expression', '그래프 에디터를 열고 드라이버를 고르면 식을 바꿀 수 있습니다'));
  };
  ctx.soundToSamples = (p) => {
    pickFiles(SOUNDS, false).then(async ([file]) => {
      if (!file) return;
      const bytes = file.bytes;
      const url = URL.createObjectURL(new Blob([bytes]));
      try {
        const sound = await soundOf({ id: 'curve', dataUrl: url });
        forgetSounds(['curve']);
        if (!sound) throw new Error(t('This file has no sound the program can read', '읽을 수 있는 소리가 없는 파일입니다'));
        const amplitudes = soundLoudness(sound, ctx.doc.fps || 24, { low: p.low, high: p.high, attack: p.attack, release: p.release, threshold: p.threshold, accumulate: p.use_accumulate, additive: p.use_additive, square: p.use_square, squareThreshold: p.sthreshold });
        app.op('graph.sound_to_samples', { ...p, amplitudes: [...amplitudes], start: p.start ?? ctx.doc.frameStart, filepath: file.name });
      } finally { URL.revokeObjectURL(url); }
    }).catch(fail(t('Could not read the sound', '소리를 읽을 수 없습니다')));
  };

  // ─────────────── motion files
  const FILES = [{ name: 'BVH', extensions: ['bvh'] }];
  const take = (file, p) => {
    const made = importBVH(ctx.doc, file.text, file.name.replace(/\.[^.]+$/, ''), importSettings(p));
    if (made.length) { ctx.doc.mode = 'OBJECT'; ctx.doc.selected = made.map((o) => o.id); ctx.doc.activeId = made[0].id; }
    app.setFrame(ctx.doc.frame);
  };
  register({
    id: 'import_anim.bvh', en: 'Motion Capture (.bvh)', ko: '모션 캡처 (.bvh)', icon: 'import', props: [...BVH_IMPORT, hidden('asked', false)], undo: false,
    exec: (c, p) => {
      const bring = (file) => { if (!file) return; take(file, p); app.commit(t('Import Motion', '모션 가져오기')); };
      const wrong = fail(t('Could not read the motion file', '모션 파일을 읽을 수 없습니다'));
      if (p.text) { bring({ text: p.text, name: p.filepath ? p.filepath.split(/[\\/]/).pop() : 'Motion.bvh' }); return; }
      if (p.filepath && isTauri) { readTextFile(p.filepath).then(bring).catch(wrong); return; }
      if (!p.asked) { askOp(app, 'import_anim.bvh', { width: 380, height: 420, run: (v) => app.op('import_anim.bvh', { ...v, asked: true }) }); return; }
      openTextFile(FILES).then(bring).catch(wrong);
    },
  });
  register({
    id: 'export_anim.bvh', en: 'Motion Capture (.bvh)', ko: '모션 캡처 (.bvh)', icon: 'export', props: [...BVH_EXPORT, hidden('asked', false)], undo: false, poll: () => activeObject(ctx.doc)?.type === 'ARMATURE',
    exec: (c, p) => {
      if (!p.asked && !p.filepath) { askOp(app, 'export_anim.bvh', { width: 380, height: 320, run: (v) => app.op('export_anim.bvh', { ...v, asked: true }) }); return; }
      const obj = activeObject(ctx.doc);
      const said = exportBVH(ctx.doc, obj, exportSettings(p));
      app.setFrame(ctx.doc.frame);
      saveTextFile(`${obj.name}.bvh`, said, FILES, p.filepath || null).then((path) => { if (path) app.status(`${t('Exported', '내보냄')}: ${path}`); }).catch(fail(t('Could not save the motion file', '모션 파일을 저장할 수 없습니다')));
    },
  });
}

/** The keying sets of the scene, in the Scene tab of the Properties editor. */
export function keyingSetPanel(app) {
  const { doc } = app;
  const set = ownSet(doc);
  const label = t('Keying Set', '키잉 세트');
  const done = () => app.changed(label, true);
  const small = (name, title, testid, act, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick: act }, icon(name, 12));
  const entry = set?.paths[set.active ?? 0] ?? null;
  const things = [['', t('(none)', '(없음)')], ['scene', t('Scene', '장면')], ['world', t('World', '월드')], ...doc.objects.flatMap((o) => [[`obj:${o.id}`, o.name], ...(o.data && typeof o.data === 'object' ? [[`data:${o.id}`, `${o.name} · ${t('Data', '데이터')}`]] : [])]), ...doc.materials.map((m) => [`mat:${m.id}`, m.name])];
  const flag = (name, en, ko) => toggle({ value: Boolean(set[name]), label: t(en, ko), testid: `keying-${name}`, onChange: (v) => { set[name] = v; done(); } });
  return panel('s-keying', t('Keying Sets', '키잉 세트'), [
    row(t('Active', '활성'), select({ value: doc.activeKeyingSet ?? '', options: [['', t('None', '없음')], ...(doc.keyingSets ?? []).map((s) => [s.id, s.name]), ...Object.entries(KEYING_SETS).map(([id, s]) => [id, t(s.en, s.ko)])], testid: 'keying-active', onChange: (v) => app.op('anim.keying_set_active_set', { type: v || 'DEFAULT' }) })),
    ...(set ? [
      row(t('Name', '이름'), textField({ value: set.name, testid: 'keying-name', onChange: (v) => { if (v.trim()) set.name = v.trim(); done(); } })),
      row(t('Description', '설명'), textField({ value: set.description ?? '', testid: 'keying-description', onChange: (v) => { set.description = v; done(); } })),
      flag('needed', 'Only Insert Needed', '필요한 키만 넣기'), flag('visual', 'Visual Keying', '보이는 대로 키 넣기'),
      h('div', { className: 'note-line' }, t('Properties it keys', '키를 넣을 속성')),
      h('div', { className: 'keying-paths' }, set.paths.map((p, i) => h('div', { className: `keying-path${(set.active ?? 0) === i ? ' on' : ''}`, dataset: { testid: `keying-path-${i}` }, onClick: () => { set.active = i; app.commitSelection(); } }, h('span', null, `${things.find(([id]) => id === p.ref)?.[1] ?? t('(none)', '(없음)')} · ${p.path || '…'}${p.whole === false ? `[${p.index}]` : ''}`)))),
      ...(entry ? [
        row(t('Of', '대상'), select({ value: entry.ref ?? '', options: things, testid: 'keying-ref', onChange: (v) => { entry.ref = v || null; done(); } })),
        row(t('Path', '경로'), textField({ value: entry.path, placeholder: 'location', testid: 'keying-path', onChange: (v) => { entry.path = v.trim(); done(); } })),
        toggle({ value: entry.whole !== false, label: t('All Parts', '모든 성분'), testid: 'keying-whole', onChange: (v) => { entry.whole = v; done(); } }),
        entry.whole === false ? row(t('Part', '성분'), select({ value: String(entry.index ?? 0), options: partNames(doc, entry), testid: 'keying-index', onChange: (v) => { entry.index = Number(v); done(); } })) : null,
        row(t('Group', '그룹'), select({ value: entry.group ?? 'KEYINGSET', options: GROUPINGS.map((g) => [g, { KEYINGSET: t('Named after the Set', '세트 이름'), NAMED: t('Named', '직접 정하기'), NONE: t('None', '없음') }[g]]), testid: 'keying-group', onChange: (v) => { entry.group = v; done(); } })),
        entry.group === 'NAMED' ? row(t('Group Name', '그룹 이름'), textField({ value: entry.groupName ?? '', testid: 'keying-groupName', onChange: (v) => { entry.groupName = v; done(); } })) : null,
      ] : []),
      h('div', { className: 'btn-pair' }, button(t('Add Path', '경로 추가'), () => app.op('anim.keying_set_path_add'), { icon: 'add', testid: 'keying-path-add' }), button(t('Remove Path', '경로 제거'), () => app.op('anim.keying_set_path_remove'), { icon: 'remove', testid: 'keying-path-remove', disabled: !entry })),
      button(t('Export as a Script...', '스크립트로 내보내기...'), () => app.op('anim.keying_set_export'), { icon: 'export', className: 'block', testid: 'keying-export' }),
    ] : [h('div', { className: 'note-line' }, t('A set of your own keys whichever properties you put in it. Right click a property to add it.', '직접 만든 세트는 넣어 둔 속성에 한꺼번에 키를 넣습니다. 속성을 오른쪽 클릭하면 넣을 수 있습니다.'))]),
  ], { icon: 'key', closed: true, actions: [small('add', t('New keying set', '새 키잉 세트'), 'keying-add', () => app.op('anim.keying_set_add')), small('remove', t('Remove this keying set', '이 키잉 세트 제거'), 'keying-remove', () => app.op('anim.keying_set_remove'), !set)] });
}
const partNames = (doc, entry) => { const target = entry.ref ? targetOf(doc, entry.ref) : null; const n = target ? partsOf(target, entry.path).length : 0; return Array.from({ length: Math.max(1, n, (entry.index ?? 0) + 1) }, (_, i) => [String(i), n === 4 ? 'WXYZ'[i] : n <= 3 && n > 1 ? 'XYZ'[i] : String(i)]); };
