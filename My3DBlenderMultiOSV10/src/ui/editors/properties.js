// The Properties editor: tabs for render, output, view layer, scene, world, object, modifiers, particles, physics,
// constraints, object data and material. Every field goes through app.changed, so it is undoable and redraws the views.
import { DISTANCE_MODELS, SCENE_AUDIO } from '../../core/speakersound.js';
import { BONE_CONSTRAINTS } from '../../core/armature.js';
import { isOldConstraint } from '../../core/constraints.js';
import { BAKE_TYPES } from '../../core/bake.js';
import { GP_EASINGS, GP_SCULPT_TOOLS } from '../../core/gpencil.js';
import { PARTICLE_PHYSICS } from '../../core/physics.js';
import { createPhysicsPanels, toggle } from '../physicsui.js';
import { createSimPanels } from '../simui.js';
import { createPhysicsTools } from '../physicstools.js';
import { canvasSurfaces, paintBrush } from '../../core/dynpaint.js';
import { activeSurface } from '../../core/simops.js';
import { modifierTools, trimsPanel } from '../meshalgoui.js';
import { denoisePanel } from '../denoiseui.js';
import { valuePanels } from '../valuepanels.js';
import { volumePanels } from '../volumeui.js';
import { childShapePanel, particleTexturePanel, textureRow, textureTab } from '../textureui.js';
import { objectMotionPanel, shutterPanel } from '../motionui.js';
import { lightRayRows, rayPanel } from '../raypanel.js';
import { GLOW_SAMPLING } from '../../core/glowlights.js';
import { cameraPanels } from '../camerapanels.js';
import { objectPanels } from '../objectpanels.js';
import { bonePanels } from '../bonepanels.js';
import { activeLayer } from '../../core/viewlayers.js';
import { RIGID_CONSTRAINT_PROPS, RIGID_CONSTRAINT_TYPES } from '../../core/rigid.js';
import { CONSTRAINTS, CONSTRAINT_GROUPS, GEOMETRY_TYPES, activeObject, getMaterial } from '../../core/doc.js';
import { CAMERA_OBJECT, trackingObject } from '../../core/trackobjects.js';
import { insertKey } from '../../core/anim.js';
import { bindNow } from '../../core/ops.js';
import { freestylePanels, materialLinePanel } from '../freestyleui.js';
import { drawingGroupPanel, ghostPanel, layerBlendRow, layerMorePanels, layerPanel, strokeMaterialTools } from '../gpencilpanels.js';
import { drawingModifiers, layerLookPanels, lineArtPanel, materialLineArtPanel, strokeMaterialPanels } from '../gpencilui.js';
import { treePanel } from '../treeui.js';
import { keyingSetPanel } from '../animui.js';
import { customPanel, ownPanels } from '../custompropsui.js';
import { PROPERTIES_CONTEXT, addonPanelSections } from '../addonui.js';
import { effectsPanel } from '../effectspanel.js';
import { markProperties, tagged, watchProperties } from '../propmenu.js';
import { pinButton, pinnable, servePanel } from '../panelops.js';
import { presetRow, whiteRows } from '../presetui.js';
import { SURFACE_EXTRAS } from '../../core/surface.js';
import { MODIFIERS, MODIFIER_GROUPS } from '../../core/modifiers.js';
import { modifierGroupMenu } from '../assetui.js';
import { isOldModifier } from '../../core/modtables.js';
import { curveWidget } from '../curvewidget.js';
import { profileWidget } from '../profilewidget.js';
import { simBaked } from '../../core/simulation.js';
import { probeBake, probeData, realtimeSettings } from '../../core/lightprobes.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { enumName, nameOf, propName, t } from '../i18n.js';
import { openMenu, openMenuBelow } from '../menus.js';
import { button, colorField, emptyNote, numField, panel, row, select, textField, vecField } from '../widgets.js';

const TABS = [
  ['render', 'render', 'Render', '렌더'], ['output', 'output', 'Output', '출력'], ['viewlayer', 'view-layer', 'View Layer', '뷰 레이어'], ['scene', 'scene', 'Scene', '장면'], ['world', 'world', 'World', '월드'], ['collection', 'collection', 'Collection', '컬렉션'], ['texture', 'texture', 'Texture', '텍스처'], null,
  ['object', 'object', 'Object', '오브젝트'], ['modifiers', 'modifier', 'Modifiers', '모디파이어'], ['particles', 'particles', 'Particles', '파티클'], ['physics', 'physics', 'Physics', '물리'], ['constraints', 'constraint', 'Constraints', '컨스트레인트'], ['effects', 'effects', 'Effects', '효과'], ['data', 'data', 'Object Data', '오브젝트 데이터'], ['material', 'material', 'Material', '재질'],
];
const TEXT_OVERFLOWS = () => [['NONE', t('Run over', '넘어감')], ['SCALE', t('Shrink to fit', '맞게 줄이기')], ['TRUNCATE', t('Cut off', '잘라 내기')]];
const NEEDS_OBJECT = new Set(['object', 'modifiers', 'particles', 'physics', 'constraints', 'effects', 'data', 'material']);
const NEEDS_MESH = new Set(['particles', 'physics']);
const NEEDS_GEOMETRY = new Set(['modifiers', 'material']);

export function createProperties(app, el, area) {
  const state = area.state ??= { tab: area.tab ?? 'object', slot: 0 };
  const pins = pinnable(app, state);
  const program = app;
  app = pins.app;
  const tabsEl = h('div', { className: 'props-tabs', dataset: { testid: 'props-tabs' } });
  const content = h('div', { className: 'props-content scroll-y', dataset: { testid: 'props-content' } });
  const root = h('div', { className: 'props-layout', dataset: { testid: 'properties' } }, tabsEl, content);
  el.append(root);
  const { onKey } = watchProperties(app, content);
  root.addEventListener('show-tab',(e) => { state.tab = e.detail; update(); });

  /** Binds a field of a target object: number, colour, toggle, list or text. `path` is a key on target. */
  const changed = (label) => (v, final) => app.changed(label, final);
  const animatable = (target, key, control, index) => {
    if (!target.id || !['location', 'rotation', 'scale'].includes(key) === false) return control;
    return control;
    void index;
  };
  const num = (target, key, label, opts = {}) => tagged(row(label ?? propName(key), numField({ value: target[key] ?? opts.def, testid: opts.testid ?? `prop-${key}`, step: opts.step ?? 0.1, min: opts.min, max: opts.max, int: opts.int, suffix: opts.suffix, onChange: (v, final) => { target[key] = v; app.changed(label ?? key, final); } })), target, key);
  const col = (target, key, label) => tagged(row(label ?? propName(key), colorField({ value: target[key], testid: `prop-${key}`, onChange: (v, final) => { target[key] = v; app.changed(label ?? key, final); } })), target, key);
  const chk = (target, key, label) => tagged(toggle({ value: target[key], label: label ?? propName(key), testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label ?? key, true); } }), target, key);
  /** A switch that shows or hides the rows under it: it gives up the focus, as a focused field keeps the panel from being built anew. */
  /** A drop-down for a setting that may not be there yet: `def` is what that means. */
  const pick = (target, key, def, options, label, also = null) => row(label, select({ value: target[key] ?? def, options, testid: `prop-${key}`, onChange: (v) => { target[key] = v; also?.(v); app.changed(label, true); } }));
  /** Which sides of a flat outline are filled. */
  const fillRow = (target, def) => pick(target, 'fillMode', def, [['FULL', t('None', '없음')], ['HALF', t('Both sides', '양면')], ['FRONT', t('Front', '앞면')], ['BACK', t('Back', '뒷면')]], t('Fill', '채우기'));
  const opens = (target, key, label) => toggle({ value: target[key], label, testid: `prop-${key}`, onChange: (v) => { target[key] = v; root.ownerDocument.activeElement?.blur(); app.changed(label, true); } });
  const sel = (target, key, options, label) => row(label ?? propName(key), select({ value: target[key], options, testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label ?? key, true); } }));
  const txt = (target, key, label) => row(label ?? propName(key), textField({ value: target[key], testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label ?? key, true); } }));
  const vec = (target, key, label, opts = {}) => [h('div', { className: 'note-line' }, label), tagged(vecField({ value: [...target[key]], step: opts.step ?? 0.1, testid: `prop-${key}`, onChange: (next, final) => { target[key] = next; app.changed(label, final); } }), target, key)];

  const objectChoices = (kind) => [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o.id !== app.doc.activeId && (kind === true || o.type === kind)).map((o) => [o.id, o.name])];

  /** A switch for a setting that may not be there yet: `def` is what that means. */
  const given = (target, key, def, label) => toggle({ value: target[key] ?? def, label, testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label, true); } });
  /** Whether a curve's bevel is round or drawn by hand, and then its drawing. `resolution`: what one without that setting has. */
  const bevelShape = (d, resolution) => [
    pick(d, 'bevelMode', 'ROUND', [['ROUND', t('Round', '둥글게')], ['PROFILE', t('Drawn Profile', '직접 그린 단면')]], t('Bevel Shape', '베벨 모양')),
    ...(d.bevelMode === 'PROFILE' ? profileWidget(d, 'bevelProfile', (final) => app.changed(t('Bevel Profile', '베벨 단면'), final), { steps: Math.max(0, d.bevelResolution ?? resolution) + 1 }) : []),
  ];
  /** A generic form from a table of property specs (modifiers, constraints). */
  /** Lists a constraint picks from: clips, a clip's tracks, cache files, a cache's paths, an armature's bones. */
  const choicesFor = (target, p) => {
    const none = [['', t('(none)', '(없음)')]];
    const clip = () => (app.doc.clips ?? []).find((c) => c.id === target.clip) ?? (app.doc.clips ?? [])[0];
    if (p.choices === 'clips') return [...none, ...(app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name])];
    if (p.choices === 'tracks') return [...none, ...((clip() && trackingObject(clip(), target.object)?.view.tracks) ?? []).map((x) => [x.name, x.name])];
    if (p.choices === 'trackingObjects') return [['', CAMERA_OBJECT], ...(clip()?.objects ?? []).map((x) => [x.name, x.name])];
    if (p.choices === 'caches') return [...none, ...(app.doc.caches ?? []).map((c) => [c.id, c.name])];
    if (p.choices === 'cachePaths') return [...none, ...Object.keys((app.doc.caches ?? []).find((c) => c.id === target.cache)?.samples ?? {}).map((x) => [x, x])];
    const rig = app.doc.objects.find((o) => o.id === target[p.bone]);
    if (p.groups && rig?.type === 'MESH') return [...none, ...(rig.data.vgroups ?? []).map((g) => [g.name, g.name])];
    return [...none, ...(rig?.type === 'ARMATURE' ? rig.data.bones.map((b) => [b.name, b.name]) : [])];
  };
  /** The rows of a constraint of an object, or of a bone (`bone`, its number). One from before it had all its settings shows those it had. */
  const constraintRows = (c, spec, index, bone = -1) => {
    const old = isOldConstraint(c);
    const form = bone < 0 ? specForm : (target, props) => boneConstraintForm(target, props);
    const run = (id, name) => button(name, () => app.op(id, { index, bone }), { className: 'block', testid: `con-${id.split('.')[1]}-${index}` });
    return [...form(c, old ? spec.old : spec.props),
      ...(old ? [run('object.constraint_update', t('Use All Settings', '설정 모두 쓰기'))] : []),
      ...(c.type === 'CHILD_OF' ? [run('constraint.childof_set_inverse', t('Set Inverse', '역행렬 설정')), run('constraint.childof_clear_inverse', t('Clear Inverse', '역행렬 지우기'))] : []),
    ];
  };
  /** The bones a constraint follows, each with its weight. */
  const targetList = (c, key) => h('div', null,
    ...c[key].map((one, i) => h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, `${t('Target', '대상')} ${i + 1}`,
      h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `target-remove-${i}` }, onClick: () => { c[key].splice(i, 1); app.changed(key, true); } }, icon('close', 12))),
    ...specForm(one, { target: { def: null, object: 'ARMATURE' }, subtarget: { def: '', bone: 'target' }, weight: { def: 1, min: 0, max: 1, step: 0.05 } }))),
    button(t('Add Target', '대상 추가'), () => { c[key].push({ target: c[key].at(-1)?.target ?? null, subtarget: '', weight: 1 }); app.changed(key, true); }, { icon: 'add', className: 'block', testid: 'target-add' }));
  const specForm = (target, props) => Object.entries(props).map(([key, p]) => {
    // A file from before this setting existed: it works as the default (or as `old` says it did), and shows it.
    if (target[key] == null && p.old) target[key] = p.old(target);
    if (target[key] === undefined && p.def !== undefined) target[key] = p.def;
    if (p.hidden || (p.when && !p.when(target))) return null;
    if (p.list) return targetList(target, key);
    if (p.texture) return textureRow(app, target, key, { name: propName(key) });
    if (key === 'textureUv' || key === 'maskUv') return row(propName(key), select({ value: target[key] ?? '', options: [['', t('(active)', '(활성)')], ...(activeObject(app.doc)?.data?.uvLayers ?? []).map((l) => [l.name, l.name])], testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(key, true); } }));
    if (p.outline) return h('div', null, h('div', { className: 'note-line' }, propName(key)), ...profileWidget(target, key, (final) => app.changed(propName(key), final), { steps: target.segments ?? 8 }));
    if (p.curve) return h('div', null, h('div', { className: 'note-line' }, propName(key)), curveWidget({ id: target.id, type: key, values: target }, (final) => app.changed(propName(key), final), { single: true, field: key }));
    if (p.rig && app.doc.objects.find((o) => o.id === target[p.bone])?.type !== 'ARMATURE') return null;
    if (p.groups && !['ARMATURE', 'MESH'].includes(app.doc.objects.find((o) => o.id === target[p.bone])?.type)) return null;
    if (p.choices || p.bone) return row(propName(key), select({ value: target[key] ?? '', options: choicesFor(target, p), testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(key, true); } }));
    if (p.action) return row(t('Action', '액션'), select({ value: target[key] ?? '', options: [['', t('(none)', '(없음)')], ...(app.doc.actions ?? []).map((a) => [a.id, a.name])], testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(key, true); } }));
    if (p.group) {
      const names = (app.doc.objects.find((o) => o.id === app.doc.activeId)?.data?.vgroups ?? []).map((g) => g.name);
      return row(propName(key), select({ value: target[key] ?? '', options: [['', t('(none)', '(없음)')], ...[...new Set([...names, target[key]].filter(Boolean))].map((n) => [n, n])], testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(key, true); } }));
    }
    if (p.object !== undefined) return row(propName(key), select({ value: target[key] ?? null, options: objectChoices(p.object), testid: `prop-${key}`, onChange: (v) => {
      target[key] = v || null;
      // A hook holds on from where its object is now.
      if (target.type === 'HOOK' && v) bindNow(app.doc, activeObject(app.doc), target);
      app.changed(key, true);
    } }));
    if (p.options) return sel(target, key, p.options);
    if (typeof p.def === 'boolean') return chk(target, key);
    if (typeof p.def === 'number' || p.number) return num(target, key, null, { step: p.step, min: p.min, max: p.limit?.(target) ?? p.max, int: p.int });
    return txt(target, key);
  });

  // A bone may answer to any object, itself included (its own bones through the Bone field): unlike objects' constraints.
  const boneConstraintForm = (c, props = BONE_CONSTRAINTS[c.type].props) => Object.entries(props).map(([key, p]) => {
    if (p.hidden || (p.when && !p.when(c))) return null;
    if (p.action) return row(t('Action', '액션'), select({ value: c[key] ?? '', options: [['', t('(none)', '(없음)')], ...(app.doc.actions ?? []).map((a) => [a.id, a.name])], testid: `prop-${key}`, onChange: (v) => { c[key] = v; app.changed(key, true); } }));
    if (p.object !== undefined) return row(propName(key), select({ value: c[key], options: [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => (typeof p.object === 'string' ? o.type === p.object : c.type !== 'SPLINE_IK' || o.type === 'CURVE')).map((o) => [o.id, o.name])], testid: `prop-${key}`, onChange: (v) => { c[key] = v || null; app.changed(key, true); } }));
    return specForm(c, { [key]: p })[0];
  });

  const rigs = bonePanels(app);
  const tools = objectPanels(app, { num, chk, sel, txt, vec, pick, opens });
  const tabRender = () => {
    const r = app.doc.render;
    return [
      ...freestylePanels(app, { num, chk, root }),
      panel('r-engine', t('Render Engine', '렌더 엔진'), [
        sel(r, 'engine', [['PATH', t('Path Tracing (CPU)', '경로 추적 (CPU)')], ['GPU', t('Path Tracing (GPU)', '경로 추적 (GPU)')], ['REALTIME', t('Real-time (GPU)', '실시간 (GPU)')]], t('Engine', '엔진')),
        // The real-time engine has settings of its own, below.
        r.engine === 'REALTIME' ? null : presetRow(app, 'sampling', t('Sampling', '샘플링')),
        r.engine === 'REALTIME' ? null : num(r, 'samples', t('Samples', '샘플'), { int: true, min: 1, max: 10000, step: 1 }),
        r.engine === 'REALTIME' ? null : presetRow(app, 'integrator', t('Light Paths', '빛 경로')),
        r.engine === 'REALTIME' ? null : num(r, 'bounces', t('Light Bounces', '빛 반사 횟수'), { int: true, min: 0, max: 64, step: 1 }),
        r.engine === 'REALTIME' ? null : num(r, 'clampDirect', t('Clamp Direct (0: off)', '직접광 제한 (0: 없음)'), { min: 0, step: 0.5, def: 0, testid: 'prop-clampDirect' }),
        r.engine === 'REALTIME' ? null : num(r, 'clampIndirect', t('Clamp Indirect (0: off)', '간접광 제한 (0: 없음)'), { min: 0, step: 0.5, def: 10, testid: 'prop-clampIndirect' }),
        r.engine === 'REALTIME' ? null : chk(r, 'denoise', t('Denoise', '디노이즈')),
        r.engine === 'REALTIME' ? null : num(r, 'seed', t('Seed', '시드'), { int: true, min: 0, step: 1 }),
        pick(r, 'viewEngine', 'REALTIME', [['REALTIME', t('Real-time', '실시간')], ['PATH', t('Path Tracing (CPU)', '경로 추적 (CPU)')]], t('Rendered View', '렌더 보기')),
        r.viewEngine === 'PATH' ? presetRow(app, 'viewSampling', t('View Preset', '보기 프리셋')) : null,
        r.viewEngine === 'PATH' ? num(r, 'viewSamples', t('View Samples', '보기 샘플'), { int: true, min: 1, max: 4096, step: 1, def: 64 }) : null,
        r.viewEngine === 'PATH' ? pick(r, 'viewPixels', 2, [[1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']], t('View Pixel Size', '보기 픽셀 크기')) : null,
        r.engine === 'REALTIME' ? null : presetRow(app, 'performance', t('Performance', '성능')),
        r.engine === 'PATH' ? num(r, 'threads', t('Threads (0: all)', '스레드 (0: 모두)'), { int: true, min: 0, max: 256, step: 1, def: 0 }) : null,
      ], { icon: 'render' }),
      r.engine === 'REALTIME' && r.viewEngine !== 'PATH' ? null : denoisePanel(app, { sel, chk, num, panel }),
      shutterPanel(app, { panel, chk, num, sel, pick }),
      panel('r-realtime', t('Real-time Renderer', '실시간 렌더러'), (() => {
        const s = (r.realtime ??= {});
        for (const [k, v] of Object.entries(realtimeSettings(app.doc))) s[k] ??= v;
        return [
          h('div', { className: 'note-line' }, t('For the real-time engine and the Rendered view.', '실시간 엔진과 렌더 보기에 적용됩니다.')),
          num(s, 'samples', t('Samples', '샘플'), { int: true, min: 1, max: 1024, step: 1, testid: 'rt-samples' }),
          sel(s, 'nodeDetail', ['PIXEL', 'BAKED'], t('Node Detail', '노드 정밀도')),
          chk(s, 'softShadows', t('Soft Shadows', '부드러운 그림자')),
          chk(s, 'worldLight', t('World Lighting', '월드 조명')),
          presetRow(app, 'raytracing', t('Ray Tracing', '광선 추적')),
          opens(s, 'reflections', t('Screen Space Reflections', '화면 공간 반사')),
          s.reflections ? [
            num(s, 'maxRoughness', t('Max Roughness', '최대 거칠기'), { step: 0.05, min: 0, max: 1 }),
            num(s, 'thickness', t('Thickness', '두께'), { step: 0.05, min: 0.0001, suffix: ' m', testid: 'rt-thickness' }),
            num(s, 'edgeFade', t('Edge Fade', '가장자리 흐림'), { step: 0.01, min: 0, max: 0.5 }),
            num(s, 'steps', t('Trace Steps', '추적 단계'), { int: true, step: 8, min: 8, max: 512 }),
          ] : null,
          opens(s, 'ambientOcclusion', t('Ambient Occlusion', '앰비언트 오클루전')),
          s.ambientOcclusion ? [
            num(s, 'aoDistance', t('Distance', '거리'), { step: 0.05, min: 0, suffix: ' m' }),
            num(s, 'aoStrength', t('Strength', '강도'), { step: 0.05, min: 0, max: 1 }),
            num(s, 'aoDirections', t('Directions', '방향 수'), { int: true, step: 1, min: 1, max: 16 }),
          ] : null,
          opens(s, 'contactShadows', t('Contact Shadows', '접촉 그림자')),
          s.contactShadows ? [
            num(s, 'contactDistance', t('Distance', '거리'), { step: 0.05, min: 0, suffix: ' m' }),
            num(s, 'contactThickness', t('Thickness', '두께'), { step: 0.05, min: 0.0001, suffix: ' m' }),
          ] : null,
          row(t('Probe Resolution', '프로브 해상도'), select({ value: String(s.probeResolution), options: [...new Set([16, 32, 64, 128, 256, 512, s.probeResolution])].sort((a, b) => a - b).map((n) => [String(n), `${n} px`]), testid: 'prop-probeResolution', onChange: (v) => { s.probeResolution = Number(v); app.changed('probeResolution', true); } })),
        ];
      })(), { icon: 'light', closed: r.engine !== 'REALTIME' }),
      panel('r-film', t('Film and Color', '필름과 색'), [
        chk(r, 'filmTransparent', t('Transparent Background', '투명 배경')),
        sel(r, 'viewTransform', ['FILMIC', 'STANDARD'], t('View Transform', '뷰 변환')),
        num(r, 'exposure', t('Exposure', '노출'), { step: 0.1 }),
        num(r, 'gamma', t('Gamma', '감마'), { step: 0.05, min: 0.1 }),
        ...whiteRows(app),
      ]),
      panel('r-bake', t('Bake', '베이크'), (() => {
        const b = (r.bake ??= { type: 'DIFFUSE', size: 512, distance: 0.5 });
        return [
          sel(b, 'type', BAKE_TYPES, t('Type', '종류')),
          num(b, 'size', t('Size', '크기'), { int: true, min: 8, max: 8192, step: 64, suffix: ' px' }),
          num(b, 'distance', t('Distance', '거리'), { step: 0.05, min: 0.001 }),
          button(t('Bake', '베이크'), () => app.op('object.bake', { type: b.type, size: b.size, distance: b.distance }), { className: 'block', testid: 'bake-run' }),
          button(t('Bake from Multiresolution', '멀티레졸루션에서 베이크'), () => app.op('object.bake', { type: b.type === 'NORMAL' ? 'NORMAL' : 'DISPLACEMENT', size: b.size, distance: b.distance, fromMultires: true }), { className: 'block', testid: 'bake-multires' }),
        ];
      })(), { icon: 'render', closed: true }),
      panel('r-run', t('Render', '렌더'), [
        button(t('Render Image', '이미지 렌더'), () => app.op('render.render'), { icon: 'render', className: 'block primary', testid: 'render-image' }),
        button(t('Render Animation', '애니메이션 렌더'), () => app.op('render.animation'), { icon: 'play', className: 'block' }),
      ]),
    ];
  };
  const tabOutput = () => {
    const r = app.doc.render;
    const doc = app.doc;
    return [
      panel('o-format', t('Format', '형식'), [
        presetRow(app, 'render'),
        num(r, 'width', t('Resolution X', '해상도 X'), { int: true, min: 1, step: 1, suffix: ' px' }),
        num(r, 'height', t('Resolution Y', '해상도 Y'), { int: true, min: 1, step: 1, suffix: ' px' }),
        num(r, 'percent', t('Scale', '배율'), { int: true, min: 1, max: 1000, step: 5, suffix: ' %' }),
        num(doc, 'fps', t('Frame Rate', '프레임 속도'), { int: true, min: 1, max: 240, step: 1, suffix: ' fps' }),
        (r.movieFormat ??= 'PNG', sel(r, 'movieFormat', ['PNG', 'MP4', 'AVI'], t('Animation File', '애니메이션 파일'))),
      ], { icon: 'output' }),
      panel('o-range', t('Frame Range', '프레임 범위'), [
        num(doc, 'frameStart', t('Frame Start', '시작 프레임'), { int: true, step: 1 }),
        num(doc, 'frameEnd', t('End', '끝'), { int: true, step: 1 }),
        num(doc, 'frameStep', t('Step', '단계'), { int: true, min: 1, step: 1 }),
      ]),
      tools.stereoPanel(),
    ];
  };
  /** Which light group an object or the world adds to: one of the view layer's, or one it names that the view layer lacks. */
  const lightGroupField = (target) => {
    const names = (activeLayer(app.doc).lightGroups ?? []).map((g) => g.name);
    const stray = target.lightGroup && !names.includes(target.lightGroup) ? [[target.lightGroup, `${target.lightGroup} (${t('not in the view layer', '뷰 레이어에 없음')})`]] : [];
    return row(t('Light Group', '라이트 그룹'), select({ value: target.lightGroup ?? '', options: [['', t('(none)', '(없음)')], ...names.map((n) => [n, n]), ...stray], testid: 'prop-lightGroup', onChange: (v) => { target.lightGroup = v || undefined; app.changed('Light Group', true); } }));
  };
  /** The object's own colour, read by the Object Info and Attribute nodes. */
  const objectColorFields = (obj) => [
    row(t('Color', '색'), colorField({ value: (obj.color ?? [1, 1, 1, 1]).slice(0, 3), testid: 'prop-object-color', onChange: (v, final) => { obj.color = [...v, obj.color?.[3] ?? 1]; app.changed('Object Color', final); } })),
    row(t('Alpha', '알파'), numField({ value: obj.color?.[3] ?? 1, step: 0.05, min: 0, max: 1, testid: 'prop-object-alpha', onChange: (v, final) => { obj.color = [...(obj.color ?? [1, 1, 1]).slice(0, 3), v]; app.changed('Object Color', final); } })),
  ];
  /** Values of the user's own, kept on the object for drivers, scripts and the Attribute node. */
  const customProps = (obj) => customPanel(app, obj, 'object');
  const tabViewLayer = () => {
    const layer = activeLayer(app.doc);
    return [
      ...tools.layerPanels(),
      panel('vl', t('Passes', '패스'), [
        chk(layer.usePass, 'combined', t('Combined', '결합')),
        chk(layer.usePass, 'z', t('Depth', '깊이')),
        chk(layer.usePass, 'normal', t('Normal', '노멀')),
        chk(layer.usePass, 'vector', t('Vector (motion)', '벡터 (움직임)')),
        chk(layer.usePass, 'shadow', t('Shadow', '그림자')),
        chk(layer.usePass, 'shadowCatcher', t('Shadow Catcher', '그림자 캐처')),
        chk(layer.usePass, 'denoisingData', t('Denoising Data', '디노이즈 데이터')),
      ], { icon: 'view-layer' }),
      // The light passes: the path tracer always gathers them; these put them on the Render Layers node.
      panel('vl-light', t('Light', '빛'), [
        ...[['Diffuse', '디퓨즈'], ['Glossy', '글로시'], ['Transmission', '투과']].flatMap(([en, ko]) => [
          h('div', { className: 'sub-head' }, t(en, ko)),
          chk(layer.usePass, `${en.toLowerCase()}Direct`, t('Direct', '직접')), chk(layer.usePass, `${en.toLowerCase()}Indirect`, t('Indirect', '간접')), chk(layer.usePass, `${en.toLowerCase()}Color`, t('Color', '색')),
        ]),
        h('div', { className: 'sub-head' }, t('Volume', '볼륨')),
        chk(layer.usePass, 'volumeDirect', t('Direct', '직접')), chk(layer.usePass, 'volumeIndirect', t('Indirect', '간접')),
        h('div', { className: 'sub-head' }, t('Other', '기타')),
        chk(layer.usePass, 'emit', t('Emission', '방출')), chk(layer.usePass, 'environment', t('Environment', '환경')), chk(layer.usePass, 'ambientOcclusion', t('Ambient Occlusion', '앰비언트 오클루전')),
        h('div', { className: 'sub-head' }, t('Data', '데이터')),
        chk(layer.usePass, 'mist', t('Mist', '안개')),
      ], { closed: true }),
      panel('vl-crypto', t('Cryptomatte', '크립토매트'), [chk(layer.usePass, 'cryptoObject', t('Object', '오브젝트')), chk(layer.usePass, 'cryptoMaterial', t('Material', '재질')), chk(layer.usePass, 'cryptoAsset', t('Asset', '애셋'))], { closed: true }),
      panel('vl-aov', t('Shader AOV', '셰이더 AOV'), [
        h('div', { className: 'note-line' }, t('Give an AOV Output node in a material the same name.', '재질의 AOV 출력 노드에 같은 이름을 쓰세요.')),
        ...(layer.aovs ?? []).map((a, i) => h('div', { className: 'sub-head' },
          textField({ value: a.name, testid: `aov-${i}`, onChange: (v) => { const old = a.name; a.name = v.trim() || old; for (const m of app.doc.materials) for (const n of m.nodes?.nodes ?? []) if (n.type === 'OUTPUT_AOV' && n.values.name === old) n.values.name = a.name; app.changed('AOV', true); } }),
          h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `aov-remove-${i}` }, onClick: () => app.op('scene.view_layer_remove_aov', { index: i }) }, icon('delete', 12)))),
        button(t('Add', '추가'), () => app.op('scene.view_layer_add_aov'), { icon: 'add', className: 'block', testid: 'aov-add' }),
      ], { closed: !layer.aovs?.length }),
      panel('vl-groups', t('Light Groups', '라이트 그룹'), [
        ...(layer.lightGroups ?? []).map((g, i) => h('div', { className: 'sub-head' },
          textField({ value: g.name, testid: `lightgroup-${i}`, onChange: (v) => {
            const old = g.name;
            g.name = v.trim() || old;
            // Renaming a group renames it where it is used.
            for (const o of app.doc.objects) if (o.lightGroup === old) o.lightGroup = g.name;
            if (app.doc.world.lightGroup === old) app.doc.world.lightGroup = g.name;
            app.changed('Light Group', true);
          } }),
          h('button', { type: 'button', className: 'icon-btn', dataset: { testid: `lightgroup-remove-${i}` }, onClick: () => app.op('scene.view_layer_remove_lightgroup', { index: i }) }, icon('close', 12)))),
        h('div', { className: 'btn-row' },
          button(t('Add Used', '사용 중인 것 추가'), () => app.op('scene.view_layer_add_used_lightgroups'), { testid: 'lightgroup-add-used' }),
          button(t('Remove Unused', '안 쓰는 것 제거'), () => app.op('scene.view_layer_remove_unused_lightgroups'), { testid: 'lightgroup-remove-unused' })),
      ], { closed: !(layer.lightGroups ?? []).length, actions: h('button', { type: 'button', className: 'icon-btn', title: t('Add Light Group', '라이트 그룹 추가'), dataset: { testid: 'lightgroup-add' }, onClick: () => app.op('scene.view_layer_add_lightgroup') }, icon('add', 12)) }),
    ];
  };
  const audioPanel = (doc) => {
    const a = (doc.audio ??= { ...SCENE_AUDIO });
    const models = { NONE: t('None', '없음'), INVERSE: t('Inverse', '반비례'), INVERSE_CLAMPED: t('Inverse Clamped', '반비례, 범위 안에서'), LINEAR: t('Linear', '일정하게'), LINEAR_CLAMPED: t('Linear Clamped', '일정하게, 범위 안에서'), EXPONENT: t('Exponential', '지수'), EXPONENT_CLAMPED: t('Exponential Clamped', '지수, 범위 안에서') };
    return panel('s-audio', t('Audio', '오디오'), [
      num(a, 'volume', t('Volume', '음량'), { step: 0.05, min: 0, max: 100, testid: 'audio-volume' }),
      pick(a, 'model', 'INVERSE_CLAMPED', DISTANCE_MODELS.map((m) => [m, models[m]]), t('Distance Model', '거리에 따라')),
      num(a, 'speed', t('Speed of Sound', '소리의 빠르기'), { step: 1, min: 0.01, suffix: ' m/s', testid: 'audio-speed' }),
      num(a, 'doppler', t('Doppler Factor', '도플러 세기'), { step: 0.1, min: 0, testid: 'audio-doppler' }),
    ], { icon: 'speaker' });
  };
  const tabScene = () => {
    const doc = app.doc;
    return [
      panel('s-scene', t('Scene', '장면'), [
        row(t('Camera', '카메라'), select({ value: doc.activeCamera, options: [[null, t('(none)', '(없음)')], ...doc.objects.filter((o) => o.type === 'CAMERA').map((o) => [o.id, o.name])], testid: 'prop-activeCamera', onChange: (v) => { doc.activeCamera = v || null; app.changed('Active Camera', true); } })),
        ...vec(doc, 'cursor', t('3D Cursor', '3D 커서')),
      ], { icon: 'scene' }),
      panel('s-gravity', t('Gravity', '중력'), vec(doc, 'gravity', t('Gravity', '중력'), { step: 0.1 })),
      panel('s-units', t('Units', '단위'), [sel(doc, 'unitSystem', ['METRIC', 'IMPERIAL'], t('Unit System', '단위계')), num(doc, 'unitScale', t('Unit Scale', '단위 배율'), { step: 0.1, min: 0.0001 })]),
      audioPanel(doc),
      dynamics.rigidWorld('s'),
      keyingSetPanel(app),
      panel('s-compositor', t('Compositing', '합성'), [
        chk(doc, 'compositorEnabled', t('Use Compositor Nodes', '컴포지터 노드 사용')),
        row(t('Device', '장치'), select({ value: doc.render.compositorDevice === 'GPU' ? 'GPU' : 'CPU', options: [['CPU', 'CPU'], ['GPU', 'GPU']], testid: 'prop-compositorDevice', onChange: (v) => { doc.render.compositorDevice = v; app.changed(t('Compositor Device', '컴포지터 장치'), true); } })),
        !doc.compositor ? button(t('Create Compositor Tree', '컴포지터 트리 만들기'), () => app.op('compositor.use_nodes'), { className: 'block' }) : null,
      ]),
    ];
  };
  const tabWorld = () => {
    const w = app.doc.world;
    return [panel('w-world', t('World', '월드'), tools.worldRows(), { icon: 'world' }), panel('w-surface', t('Surface', '표면'), [
      col(w, 'color', t('Color', '색')),
      num(w, 'strength', t('Strength', '강도'), { step: 0.1, min: 0 }),
      w.useNodes ? h('div', { className: 'note-line' }, t('Node tree is in use: edit it in the Node Editor (World).', '노드 트리를 쓰는 중입니다. 노드 에디터(월드)에서 편집하세요.')) : button(t('Use Nodes', '노드 사용'), () => app.op('world.use_nodes'), { className: 'block', testid: 'world-use-nodes' }),
      w.useNodes ? chk(w, 'useNodes', t('Use Nodes', '노드 사용')) : null,
    ], { icon: 'world' }),
    panel('w-mist', t('Mist Pass', '안개 패스'), [
      num(w.mist ??= { start: 5, depth: 25, falloff: 'QUADRATIC' }, 'start', t('Start', '시작'), { step: 0.5, min: 0 }),
      num(w.mist, 'depth', t('Depth', '깊이'), { step: 0.5, min: 0.001 }),
      sel(w.mist, 'falloff', ['QUADRATIC', 'LINEAR', 'INVERSE_QUADRATIC'], t('Falloff', '감쇠')),
    ], { closed: true }),
    panel('w-ao', t('Ambient Occlusion', '앰비언트 오클루전'), [num(w, 'aoDistance', t('Distance', '거리'), { step: 0.5, min: 0.001, def: 10 })], { closed: true }),
    panel('w-lightgroup', t('Light Group', '라이트 그룹'), [lightGroupField(w)], { closed: !w.lightGroup })];
  };
  const tabObject = (obj) => {
    const items = [
      tools.libraryPanel(obj),
      panel('ob-transform', t('Transform', '트랜스폼'), [
        ...vec(obj, 'location', t('Location', '위치')),
        ...vec(obj, 'rotation', t('Rotation', '회전'), { step: 1 }),
        ...vec(obj, 'scale', t('Scale', '크기'), { step: 0.05 }),
        sel(obj, 'rotationMode', ['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'], t('Rotation Mode', '회전 순서')),
        h('div', { className: 'btn-row' },
          button(t('Key', '키'), () => app.op('anim.keyframe_insert'), { icon: 'keyframe', testid: 'key-transform', title: t('Insert a keyframe on location, rotation and scale', '위치·회전·크기에 키프레임 삽입') })),
      ], { icon: 'tool-transform' }),
      tools.deltaPanel(obj),
      panel('ob-relations', t('Relations', '관계'), [
        row(t('Parent', '부모'), select({ value: obj.parent, options: objectChoices(true), testid: 'prop-parent', onChange: (v) => { obj.parent = v || null; if (!v) delete obj.parentInverse; app.changed('Parent', true); } })),
        ...tools.relationRows(obj),
      ], { closed: true, icon: 'parent' }),
      panel('ob-visibility', t('Visibility', '표시'), [
        chk(obj, 'hide', t('Hide in Viewport', '뷰포트에서 숨기기')),
        chk(obj, 'hideRender', t('Hide in Renders', '렌더에서 숨기기')),
        chk(obj, 'hideSelect', t('Not Selectable', '선택 불가')),
        chk(obj, 'showWire', t('Show Wireframe', '와이어프레임 표시')),
        GEOMETRY_TYPES.has(obj.type) ? chk(obj, 'shadowCatcher', t('Shadow Catcher', '그림자 캐처')) : null,
        ...tools.visibilityRows(obj),
      ], { closed: true }),
      rayPanel(obj, { panel, chk }),
      obj.type === 'CAMERA' || obj.type === 'EMPTY' || obj.type === 'VOLUME' || obj.type === 'GPENCIL' || GEOMETRY_TYPES.has(obj.type) ? objectMotionPanel(app, obj, { panel, chk, num }) : null,
      panel('ob-passindex', t('Pass Index', '패스 인덱스'), [num(obj, 'passIndex', t('Pass Index', '패스 인덱스'), { int: true, step: 1, min: 0, def: 0 })], { closed: true }),
      ...(obj.type === 'LIGHT' || GEOMETRY_TYPES.has(obj.type) ? [panel('ob-shading', t('Shading', '셰이딩'), [lightGroupField(obj), ...(obj.type === 'LIGHT' ? [] : objectColorFields(obj))], { closed: !obj.lightGroup && !obj.color })] : []),
      tools.lightLinkPanel(obj),
      ...(GEOMETRY_TYPES.has(obj.type) ? [lineArtPanel(app, obj, root)] : []),
      customProps(obj),
      panel('ob-custom', t('Drivers', '드라이버'), [
        ...(obj.drivers ?? []).map((d, i) => h('div', { className: 'sub-panel' },
          h('div', { className: 'sub-head' }, h('span', { className: 'name' }, d.path), h('button', { type: 'button', className: 'icon-btn', onClick: () => { obj.drivers.splice(i, 1); app.changed('Remove Driver', true); } }, icon('close', 12))),
          txt(d, 'path', t('Property', '속성')), txt(d, 'expression', t('Expression', '식')))),
        button(t('Add Driver', '드라이버 추가'), () => app.op('object.driver_add'), { icon: 'add', className: 'block' }),
      ], { closed: true }),
    ];
    return items;
  };
  const tabModifiers = (obj) => {
    const addMenu = () => MODIFIER_GROUPS.map(([key, en, ko]) => ({
      label: t(en, ko),
      items: Object.entries(MODIFIERS).filter(([type, m]) => m.group === key && (type === 'NODES' || (obj.type !== 'GPENCIL' && (m.on === 'VOLUME') === (obj.type === 'VOLUME')))).map(([type, m]) => ({ label: nameOf(m), icon: m.icon, testid: `add-mod-${type}`, disabled: !app.canRun('object.modifier_add'), onClick: () => app.op('object.modifier_add', { type }) })),
    }));
    const list = [button(t('Add Modifier', '모디파이어 추가'), (e) => openMenuBelow(e.currentTarget, [...addMenu(), ...(app.canRun('object.modifier_add') ? modifierGroupMenu(app) : [])]), { icon: 'add', className: 'block', testid: 'add-modifier' })];
    if (!app.canRun('object.modifier_add') && app.doc.mode !== 'OBJECT') list.push(h('div', { className: 'note-line' }, t('Modifiers can be added in Object Mode.', '모디파이어는 오브젝트 모드에서 추가할 수 있습니다.')));
    obj.modifiers.forEach((mod, index) => {
      const spec = MODIFIERS[mod.type];
      list.push(panel(`mod-${obj.id}-${index}`, nameOf(spec), [
        ...(mod.baked ? [] : specForm(mod, isOldModifier(mod) ? spec.old : spec.props)),
        isOldModifier(mod) ? button(t('Use All Settings', '설정 모두 쓰기'), () => app.op('object.modifier_update', { index }), { className: 'block', testid: `mod-update-${index}`, title: t('This modifier is from an older file and works as it did then', '이전 파일의 모디파이어라서 그때와 같이 동작합니다') }) : null,
        mod.type === 'OCEAN' ? h('div', { className: 'note-line' }, mod.baked ? t(`Baked, frames ${mod.baked.start} to ${mod.baked.end}. Free it to change its settings.`, `${mod.baked.start}~${mod.baked.end} 프레임을 구웠습니다. 설정을 바꾸려면 지우세요.`) : t('Baked, the sea keeps its frames, and foam gathers over them.', '구우면 바다가 그 프레임들로 고정되고 거품이 쌓입니다.')) : null,
        mod.type === 'OCEAN' ? button(mod.baked ? t('Delete Bake', '구운 것 지우기') : t('Bake Ocean', '바다 굽기'), () => app.op('object.ocean_bake', { modifier: mod.name, free: Boolean(mod.baked) }), { className: 'block', testid: `mod-ocean-bake-${index}`, icon: mod.baked ? 'delete' : 'mod-ocean' }) : null,
        spec.bind ? h('div', { className: 'btn-row' },
          button(mod.type === 'HOOK' ? t('Reset Hook', '훅 다시 잡기') : mod.bound ? t('Bind Again', '다시 바인드') : t('Bind', '바인드'), () => app.op('object.modifier_bind', { index }), { testid: `mod-bind-${index}`, className: mod.bound ? '' : 'primary', disabled: !app.canRun('object.modifier_bind') || (mod.type === 'LAPLACIANDEFORM' ? !mod.vertexGroup : mod.type !== 'CORRECTIVE_SMOOTH' && mod.object == null) }),
          button(t('Unbind', '바인드 해제'), () => app.op('object.modifier_bind', { index, unbind: true }), { testid: `mod-unbind-${index}`, disabled: !mod.bound || !app.canRun('object.modifier_bind') })) : null,
        spec.bind && !mod.bound && (mod.type !== 'CORRECTIVE_SMOOTH' || mod.restSource === 'BIND') ? h('div', { className: 'note-line' }, mod.type === 'LAPLACIANDEFORM' && !mod.vertexGroup ? t('Choose the group that is held, then bind.', '고정할 그룹을 고른 뒤 바인드하세요.') : mod.type !== 'CORRECTIVE_SMOOTH' && mod.type !== 'LAPLACIANDEFORM' && mod.object == null ? t('Choose an object, then bind.', '오브젝트를 고른 뒤 바인드하세요.') : t('Has no effect until it is bound.', '바인드하기 전에는 효과가 없습니다.')) : null,
        mod.type === 'EXPLODE' && !obj.particles?.some((s) => s.kind !== 'HAIR') ? h('div', { className: 'note-line' }, t('Needs a particle emitter on this object.', '이 오브젝트에 파티클 방출기가 있어야 합니다.')) : null,
        ...(mod.type === 'NODES' ? treePanel(app, obj, mod, index) : []),
        h('div', { className: 'btn-row' },
          button(t('Apply', '적용'), () => app.op('object.modifier_apply', { index }), { testid: `mod-apply-${index}`, disabled: !app.canRun('object.modifier_apply') })),
        ...modifierTools(app, obj, mod),
      ], {
        icon: spec.icon,
        actions: [
          tools.modifierMenu(obj, mod, index),
          h('button', { type: 'button', className: 'icon-btn', title: t('Show in Viewport', '뷰포트에 표시'), style: { color: mod.show === false ? '' : 'var(--accent)' }, dataset: { testid: `mod-show-${index}` }, onClick: () => { mod.show = mod.show === false; app.changed('Toggle Modifier', true); } }, icon(mod.show === false ? 'eye-off' : 'eye', 13)),
          h('button', { type: 'button', className: 'icon-btn', title: t('Show in Renders', '렌더에 표시'), style: { color: mod.showRender === false ? '' : 'var(--accent)' }, onClick: () => { mod.showRender = mod.showRender === false; app.changed('Toggle Modifier', true); } }, icon('camera-render', 13)),
          h('button', { type: 'button', className: 'icon-btn', title: t('Move up', '위로'), onClick: () => app.op('object.modifier_move', { index, to: index - 1 }) }, icon('up', 11)),
          h('button', { type: 'button', className: 'icon-btn', title: t('Move down', '아래로'), onClick: () => app.op('object.modifier_move', { index, to: index + 1 }) }, icon('down', 11)),
          h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `mod-remove-${index}` }, onClick: () => app.op('object.modifier_remove', { index }) }, icon('close', 12)),
        ],
      }));
    });
    if (!obj.modifiers.length) list.push(emptyNote(t('No modifiers', '모디파이어 없음')));
    return list;
  };
  const bakeNote = () => [h('div', { className: 'note-line' }, t('Bake to see it move.', '베이크해야 움직임이 보입니다.')), button(t('Bake All', '모두 베이크'), () => app.op('ptcache.bake_all'), { icon: 'physics', className: 'block', testid: 'particles-bake' })];
  /** The objects a keyed system visits, in order, with a row to add one more. */
  const particleKeys = (p, obj) => {
    const choices = objectChoices(true).filter(([id]) => id && id !== obj.id);
    const set = (fn) => (v) => { fn(v); app.changed('Keys', true); };
    return [
      ...(p.keys ??= []).map((id, i) => row(t(`Target ${i + 1}`, `목표 ${i + 1}`), h('div', { className: 'btn-row', style: { flexWrap: 'nowrap' } }, select({ value: id ?? '', options: [...(id ? [] : [['', '—']]), ...choices], testid: `particle-key-${i}`, onChange: set((v) => { p.keys[i] = v; }) }), dynamics.targetButtons(obj.particles.indexOf(p), i, p.keys.length, 'particle-key')))),
      row(t('Add Target', '목표 추가'), select({ value: '', options: [['', '—'], ...choices], testid: 'particle-key-add', onChange: set((v) => { if (v) p.keys.push(v); }) })),
    ];
  };
  const sims = createSimPanels(app, { num });
  const physics = createPhysicsPanels(app, { num, chk, sel, txt, vec, objectChoices, targetButtons: (...args) => dynamics.targetButtons(...args) });
  const dynamics = createPhysicsTools(app, { num, chk }, physics.weights);
  const tabParticles = (obj) => {
    const list = [h('div', { className: 'btn-row' },
      button(t('Add Emitter', '방출기 추가'), () => app.op('object.particle_system_add', { kind: 'EMITTER' }), { icon: 'add', testid: 'add-particles' }),
      button(t('Add Hair', '헤어 추가'), () => app.op('object.particle_system_add', { kind: 'HAIR' }), { icon: 'add' }))];
    (obj.particles ?? []).forEach((p, index) => {
      list.push(panel(`ps-${index}`, p.name, [
        txt(p, 'name', t('Name', '이름')), ...dynamics.sharing(p, index),
        p.hair || p.fluidSource ? null : num(p, 'count', t('Number', '개수'), { int: true, min: 0, step: 10 }),
        p.fluidSource ? physics.fluidParticles(p) : p.kind === 'HAIR' ? [...(p.hair ? [] : [num(p, 'hairLength', null, { step: 0.05, min: 0 }), num(p, 'hairSegments', null, { int: true, min: 1, step: 1 })]), ...physics.hair(p, index), ...dynamics.hairLink(p, index), chk(p, 'hairDynamics', t('Hair Dynamics', '헤어 다이내믹스')), p.hairDynamics ? [dynamics.presets('hair_dynamics', p, index), num(p, 'hairStiffness', null, { step: 0.05, min: 0, max: 1 }), num(p, 'hairDamping', null, { step: 0.05, min: 0, max: 1 }), num(p, 'gravity', null, { step: 0.1 }), bakeNote()] : null] : [
          (p.physics ??= 'NEWTON', sel(p, 'physics', PARTICLE_PHYSICS)),
          (p.physics ?? 'NEWTON') === 'KEYED' ? particleKeys(p, obj) : null,
          p.physics === 'BOIDS' ? physics.boids(p, index) : null,
          p.physics === 'BOIDS' && !p.boids ? [
            num(p, 'boidSpeed', null, { step: 0.1, min: 0.01 }), num(p, 'boidDistance', null, { step: 0.1, min: 0.01 }), num(p, 'boidSeparate', null, { step: 0.1, min: 0 }), num(p, 'boidAlign', null, { step: 0.1, min: 0 }), num(p, 'boidCohere', null, { step: 0.1, min: 0 }),
            row(t('Goal', '목표'), select({ value: p.goal ?? '', options: objectChoices(true), testid: 'prop-goal', onChange: (v) => { p.goal = v || null; app.changed('goal', true); } })), p.goal ? num(p, 'boidGoal', null, { step: 0.1, min: 0 }) : null,
          ] : null,
          p.physics === 'FLUID' ? [num(p, 'fluidRadius', null, { step: 0.01, min: 0.01 }), num(p, 'fluidStiffness', null, { step: 0.05, min: 0, max: 1 }), num(p, 'fluidViscosity', null, { step: 0.05, min: 0, max: 1 })] : null,
          p.physics === 'BOIDS' || p.physics === 'FLUID' ? bakeNote() : null,
          num(p, 'frameStart', null, { step: 1 }), num(p, 'frameEnd', null, { step: 1 }), num(p, 'lifetime', null, { step: 1, min: 1 }),
          num(p, 'velocity', null, { step: 0.1 }), num(p, 'randomVelocity', null, { step: 0.1, min: 0 }), num(p, 'gravity', null, { step: 0.1 }),
        ],
        p.hair || p.fluidSource ? null : num(p, 'seed', null, { int: true, min: 0, step: 1 }),
        p.kind === 'HAIR' || p.fluidSource ? null : num(p, 'bounce', null, { step: 0.05, min: 0, max: 1 }), p.kind === 'HAIR' || p.fluidSource ? null : num(p, 'damping', null, { step: 0.05, min: 0, max: 1, def: 0, testid: 'particle-damping' }),
        num(p, 'children', null, { int: true, min: 0, step: 1 }), num(p, 'childRadius', null, { step: 0.01, min: 0 }),
        childShapePanel(app, p, index, { num }), p.fluidSource ? null : particleTexturePanel(app, p, index, { num, objectChoices }),
        ...(p.kind === 'HAIR' ? [] : [...physics.stand(p, index, objectChoices), ...dynamics.instances(p, index)]),
        p.fluidSource ? null : physics.weights(`ps-${index}`, p), dynamics.caches(`ps-${index}`, obj, 'PARTICLES', index),
        p.kind === 'HAIR' ? null : physics.particleExport(p, index),
      ].filter(Boolean), { icon: 'particles', actions: [...dynamics.systemActions(obj, index), h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), onClick: () => app.op('object.particle_system_remove', { index }) }, icon('close', 12))] }));
    });
    if (!obj.particles?.length) list.push(emptyNote(t('No particle systems', '파티클 시스템 없음')));
    return list;
  };
  const tabPhysics = (obj) => {
    const out = [panel('ph-add', t('Enable Physics', '물리 켜기'), [
      h('div', { className: 'btn-row' },
        button(t('Rigid Body', '강체'), () => (obj.rigidBody ? app.op('rigidbody.object_remove') : app.op('rigidbody.object_add')), { className: obj.rigidBody ? 'primary' : '', testid: 'phys-rigid' }),
        button(t('Cloth', '천'), () => app.op('object.cloth_toggle'), { className: obj.cloth ? 'primary' : '', testid: 'phys-cloth' })),
      h('div', { className: 'btn-row' },
        button(t('Soft Body', '소프트 바디'), () => app.op('object.softbody_toggle'), { className: obj.softBody ? 'primary' : '', testid: 'phys-soft' }),
        button(t('Collision', '충돌'), () => app.op('object.collision_toggle'), { className: obj.collision ? 'primary' : '', testid: 'phys-collision' })),
      h('div', { className: 'btn-row' },
        button(t('Smoke Domain', '연기 도메인'), () => app.op('object.smoke_domain_toggle'), { className: obj.smoke ? 'primary' : '', testid: 'phys-smoke-domain' }),
        button(t('Smoke Flow', '연기 흐름'), () => app.op('object.smoke_flow_toggle'), { className: obj.smokeFlow ? 'primary' : '', testid: 'phys-smoke-flow' })),
      h('div', { className: 'btn-row' },
        button(t('Liquid Domain', '액체 도메인'), () => app.op('object.fluid_domain_toggle'), { className: obj.fluid ? 'primary' : '', testid: 'phys-fluid-domain' }),
        button(t('Liquid Flow', '액체 흐름'), () => app.op('object.fluid_flow_toggle'), { className: obj.fluidFlow ? 'primary' : '', testid: 'phys-fluid-flow' })),
      h('div', { className: 'btn-row' },
        button(t('Paint Canvas', '페인트 캔버스'), () => app.op('dpaint.type_toggle', { type: 'CANVAS' }), { className: obj.dynamicPaint?.role === 'CANVAS' ? 'primary' : '', testid: 'phys-paint-canvas' }),
        button(t('Paint Brush', '페인트 브러시'), () => app.op('dpaint.type_toggle', { type: 'BRUSH' }), { className: paintBrush(obj) ? 'primary' : '', testid: 'phys-paint-brush' })),
      h('div', { className: 'btn-row' },
        button(t('Fluid Guide', '유체 가이드'), () => app.op('object.fluid_guide_toggle'), { className: obj.fluidGuide ? 'primary' : '', testid: 'phys-fluid-guide' })),
    ], { icon: 'physics' })];
    if (obj.smoke) {
      const s = obj.smoke;
      out.push(panel('ph-smoke', t('Smoke Domain', '연기 도메인'), [num(s, 'res', t('Resolution', '해상도'), { int: true, step: 4, min: 8, max: 128 }), num(s, 'buoyancy', t('Buoyancy', '부력'), { step: 0.1 }), num(s, 'vorticity', t('Vorticity', '와류'), { step: 0.05, min: 0 }), num(s, 'dissipation', t('Dissipation', '소산'), { step: 0.001, min: 0.9, max: 1 }), num(s, 'density', t('Density', '밀도'), { step: 0.5, min: 0.01 }), row(t('Smoke Color', '연기 색'), colorField({ value: s.colour, onChange: (v, final) => { s.colour = v; app.changed('Smoke Color', final); } })), row(t('Flame Color', '불꽃 색'), colorField({ value: s.flame, onChange: (v, final) => { s.flame = v; app.changed('Flame Color', final); } })), num(s, 'flameStrength', t('Flame Strength', '불꽃 세기'), { step: 1, min: 0 }), h('div', { className: 'note-line' }, simBaked(obj) ? dynamics.bakedText(obj) : t('Not baked yet: press Bake All Simulations', '아직 베이크 전: 모든 시뮬레이션 베이크를 누르세요'))]), dynamics.fluidCache(obj), ...physics.smoke(s));
    }
    if (obj.smokeFlow) {
      const s = obj.smokeFlow;
      out.push(panel('ph-smoke-flow', t('Smoke Flow', '연기 흐름'), [sel(s, 'kind', ['SMOKE', 'FIRE', 'BOTH'], t('Type', '종류')), num(s, 'amount', t('Amount', '양'), { step: 0.1, min: 0 }), num(s, 'temperature', t('Heat', '열'), { step: 0.1 }), num(s, 'start', t('Start', '시작'), { int: true, step: 1 }), num(s, 'end', t('End', '끝'), { int: true, step: 1 }), ...physics.smokeFlow(s)]));
    }
    if (obj.fluid) {
      const s = obj.fluid;
      out.push(panel('ph-fluid', t('Liquid Domain', '액체 도메인'), [num(s, 'res', t('Resolution', '해상도'), { int: true, step: 2, min: 6, max: 64 }), num(s, 'flip', t('FLIP Ratio', 'FLIP 비율'), { step: 0.01, min: 0, max: 1 }), num(s, 'particlesPerCell', t('Particles per Cell', '셀당 입자'), { int: true, step: 1, min: 1, max: 27 }),
        dynamics.presets('fluid', s), (s.viscosity ??= 0, num(s, 'viscosity', t('Viscosity', '점성'), { step: 0.01, min: 0 })), ...dynamics.liquidMesh(s),
        (s.surfaceTension ??= 0, num(s, 'surfaceTension', t('Surface Tension', '표면 장력'), { step: 0.01, min: 0 })),
        (s.foam ??= false, chk(s, 'foam', t('Foam, Spray and Bubbles', '거품·물보라·기포'))),
        ...(s.foam ? [
          (s.foamThreshold ??= 1.5, num(s, 'foamThreshold', t('Speed Threshold', '속도 기준'), { step: 0.1, min: 0 })),
          (s.foamRate ??= 60, num(s, 'foamRate', t('Rate', '생성량'), { step: 5, min: 0 })),
          (s.foamLife ??= 1.5, num(s, 'foamLife', t('Lifetime', '수명'), { step: 0.1, min: 0.05, suffix: ' s' })),
          (s.foamSize ??= 0.15, num(s, 'foamSize', t('Size', '크기'), { step: 0.01, min: 0.01 })),
          obj.materials.filter(Boolean).length < 2 ? button(t('Add Foam Material', '거품 재질 추가'), () => app.op('object.fluid_foam_material'), { className: 'block', testid: 'fluid-foam-material' }) : null,
        ].filter(Boolean) : []),
        ...physics.liquid(s),
        h('div', { className: 'note-line' }, simBaked(obj) ? dynamics.bakedText(obj) : t('Not baked yet: press Bake All Simulations', '아직 베이크 전: 모든 시뮬레이션 베이크를 누르세요'))]), dynamics.fluidCache(obj), ...physics.liquidMore(s, obj));
    }
    if (obj.fluidGuide) out.push(physics.fluidGuide(obj.fluidGuide));
    if (obj.collision) out.push(sims.collision(obj));
    if (obj.fluidFlow) {
      const s = obj.fluidFlow;
      out.push(panel('ph-fluid-flow', t('Liquid Flow', '액체 흐름'), [sel(s, 'kind', ['GEOMETRY', 'INFLOW'], t('Type', '종류'))]));
    }
    if (obj.dynamicPaint?.role === 'CANVAS') out.push(dynamics.surfaces(obj));
    if (canvasSurfaces(obj).length) {
      const s = canvasSurfaces(obj)[activeSurface(obj)];
      s.surface ??= 'PAINT';
      out.push(panel('ph-paint', t('Paint Canvas', '페인트 캔버스'), [sel(s, 'surface', [['PAINT', t('Paint', '페인트')], ['WEIGHT', t('Weight', '웨이트')], ['WAVE', t('Waves', '파동')]], t('Surface', '표면')),
        ...(s.surface === 'WEIGHT' ? [dynamics.paintOutputs(obj)] : []),
        ...(s.surface === 'WAVE' ? [(s.waveSpeed ??= 0.4, num(s, 'waveSpeed', t('Wave Speed', '파동 속도'), { step: 0.05, min: 0.01, max: 0.5 })), (s.waveDamping ??= 0.04, num(s, 'waveDamping', t('Damping', '감쇠'), { step: 0.01, min: 0, max: 1 })), (s.waveStrength ??= 0.3, num(s, 'waveStrength', t('Depth', '깊이'), { step: 0.05 }))] : []),
        num(s, 'fade', t('Fade', '옅어짐'), { step: 0.005, min: 0, max: 1 }), num(s, 'spread', t('Spread', '번짐'), { step: 0.05, min: 0, max: 1 }), num(s, 'displace', t('Dent', '패임'), { step: 0.01 }), row(t('Base Color', '바탕색'), colorField({ value: s.base, onChange: (v, final) => { s.base = v; app.changed('Base Color', final); } }))]), s.surface === 'WEIGHT' ? null : dynamics.paintOutputs(obj), ...physics.canvas(s, activeSurface(obj)), dynamics.caches('ph-paint', obj, 'DYNAMIC_PAINT', activeSurface(obj)));
    }
    if (paintBrush(obj)) out.push(panel('ph-paint-brush', t('Paint Brush', '페인트 브러시'), physics.brush(paintBrush(obj), obj)));
    if (obj.rigidBody) {
      out.push(...sims.rigid(obj, dynamics.rigidTools()), dynamics.rigidWorld());
    }
    {
      const menu = () => RIGID_CONSTRAINT_TYPES.map((type) => ({ label: enumName(type), onClick: () => app.op('rigidbody.connect', { type }) }));
      out.push(panel('ph-rigid-tools', t('Rigid Body Tools', '강체 도구'), [
        button(t('Connect Selected...', '선택한 것 연결...'), (e) => openMenuBelow(e.currentTarget, menu()), { icon: 'constraint', className: 'block', testid: 'rigid-connect' }),
        button(t('Bake to Keyframes', '키프레임으로 베이크'), () => app.op('rigidbody.bake_to_keyframes'), { className: 'block', testid: 'rigid-bake-keys' }),
        obj.rigidConstraint
          ? button(t('Remove Constraint', '제약 제거'), () => app.op('rigidbody.constraint_remove'), { className: 'block', testid: 'rigid-constraint-remove' })
          : button(t('Make a Constraint Here', '여기에 제약 만들기'), () => app.op('rigidbody.constraint_add'), { className: 'block', testid: 'rigid-constraint-add' }),
      ], { icon: 'constraint' }));
    }
    if (obj.rigidConstraint) {
      const c = obj.rigidConstraint;
      out.push(panel('ph-rigid-constraint', t('Rigid Body Constraint', '강체 제약'), [sel(c, 'type', RIGID_CONSTRAINT_TYPES), chk(c, 'enabled', t('Enabled', '켜기')), ...specForm(c, RIGID_CONSTRAINT_PROPS)], { icon: 'constraint' }));
    }
    if (obj.cloth) out.push(...sims.cloth(obj, dynamics.presets('cloth', obj.cloth)), physics.weights('ph-cloth', obj.cloth), dynamics.caches('ph-cloth', obj, 'CLOTH'));
    if (obj.softBody) out.push(...sims.soft(obj), physics.weights('ph-soft', obj.softBody), dynamics.caches('ph-soft', obj, 'SOFT_BODY'));
    if (obj.field) out.push(...physics.field(obj));
    out.push(panel('ph-bake', t('Bake', '베이크'), [
      button(t('Bake All Dynamics', '모든 시뮬레이션 베이크'), () => app.op('ptcache.bake_all'), { icon: 'physics', className: 'block primary', testid: 'bake-all' }),
      button(t('Calculate All to Frame', '모두 지금 프레임까지 계산'), () => app.op('ptcache.bake_all', { bake: false }), { icon: 'next', className: 'block', testid: 'calculate-all' }),
      button(t('Unlock All Bakes', '모든 베이크 해제'), () => app.op('ptcache.free_bake_all'), { icon: 'unlock', className: 'block', disabled: !app.canRun('ptcache.free_bake_all'), testid: 'free-bake-all' }),
      button(t('Delete All Bakes', '모든 베이크 지우기'), () => app.op('ptcache.free_all'), { icon: 'delete', className: 'block', testid: 'free-all' }),
    ]));
    return out.filter(Boolean);
  };
  const tabConstraints = (obj) => {
    const menu = () => CONSTRAINT_GROUPS.map((g) => ({ label: nameOf(g), testid: `con-group-${g.en.replace(/ /g, '-').toLowerCase()}`, items: g.types.map((type) => ({ label: nameOf(CONSTRAINTS[type]), testid: `con-add-${type}`, onClick: () => app.op('object.constraint_add', { type }) })) }));
    const list = [button(t('Add Constraint', '컨스트레인트 추가'), (e) => openMenuBelow(e.currentTarget, menu()), { icon: 'add', className: 'block', testid: 'add-constraint' })];
    obj.constraints.forEach((c, index) => {
      const spec = CONSTRAINTS[c.type];
      const more = c.type === 'TRANSFORM_CACHE' ? [button(t('Open Cache File...', '캐시 파일 열기...'), () => app.op('cachefile.open'), { icon: 'open', className: 'block', testid: `cache-open-${index}` }), ...tools.cacheLayers(c.cache)]
        : (c.type === 'CAMERA_SOLVER' || c.type === 'OBJECT_SOLVER') && !(app.doc.clips ?? []).some((x) => x.solve?.camera?.length) ? [emptyNote(t('Solve the camera in the Movie Clip Editor first.', '먼저 무비 클립 에디터에서 카메라를 푸세요.'))] : [];
      list.push(panel(`con-${obj.id}-${index}`, nameOf(spec), [chk(c, 'enabled', t('Enabled', '켜기')), ...constraintRows(c, spec, index), ...more], { icon: 'constraint', actions: [tools.constraintMenu(c, index, obj.constraints.length), h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), onClick: () => app.op('object.constraint_remove', { index }) }, icon('close', 12))] }));
    });
    if (!obj.constraints.length) list.push(emptyNote(t('No constraints', '컨스트레인트 없음')));
    return list;
  };
  const tabData = (obj) => {
    const d = obj.data;
    switch (obj.type) {
      case 'MESH': {
        return [
          panel('d-mesh', t('Geometry', '지오메트리'), [
            h('div', { className: 'note-line', dataset: { testid: 'mesh-counts' } }, `${t('Vertices', '꼭짓점')} ${d.verts.length} · ${t('Faces', '면')} ${d.faces.length}`),
            chk(d, 'smooth', t('Shade Smooth', '부드러운 셰이딩')),
          ], { icon: 'mesh' }),
          tools.groupPanel(obj), tools.vertexPanel(obj), tools.keyPanel(obj),
        ];
      }
      case 'LIGHT':
        return [panel('d-light', t('Light', '조명'), [
          sel(d, 'kind', ['POINT', 'SUN', 'SPOT', 'AREA'], t('Type', '종류')),
          col(d, 'color', t('Color', '색')),
          num(d, 'energy', d.kind === 'SUN' ? t('Strength', '강도') : t('Power', '파워'), { step: d.kind === 'SUN' ? 0.1 : 10, min: 0, suffix: d.kind === 'SUN' ? '' : ' W' }),
          d.kind === 'AREA' ? null : num(d, 'radius', t('Radius', '반지름'), { step: 0.01, min: 0 }),
          d.kind === 'POINT' || d.kind === 'SPOT' ? chk(d, 'softFalloff',t('Soft Falloff', '부드러운 감쇠')) : null,
          d.kind === 'SPOT' ? [num(d, 'spotSize', t('Spot Size', '스폿 크기'), { step: 1, min: 1, max: 180, suffix: '°' }), num(d, 'spotBlend', t('Blend', '혼합'), { step: 0.05, min: 0, max: 1 })] : null,
          d.kind === 'AREA' ? [
            pick(d, 'shape', 'SQUARE', [['SQUARE', t('Square', '정사각형')], ['RECTANGLE', t('Rectangle', '직사각형')], ['DISK', t('Disk', '원판')], ['ELLIPSE', t('Ellipse', '타원')]], t('Shape', '모양')),
            num(d, 'size', d.shape === 'RECTANGLE' || d.shape === 'ELLIPSE' ? t('Size X', '크기 X') : t('Size', '크기'), { step: 0.1, min: 0 }),
            d.shape === 'RECTANGLE' || d.shape === 'ELLIPSE' ? num(d, 'sizeY', t('Size Y', '크기 Y'), { step: 0.1, min: 0, def: d.size }) : null,
            num(d, 'spread', t('Spread', '퍼짐'), { step: 1, min: 1, max: 180, suffix: '°', def: 180 }),
          ] : null,
          chk(d, 'castShadow', t('Cast Shadow', '그림자')), ...lightRayRows(d, { num, chk }),
          d.useNodes ? [chk(d, 'useNodes', t('Use Nodes', '노드 사용')), h('div', { className: 'note-line' }, t('The color is multiplied by the node tree: edit it in the Node Editor (Light).', '노드 트리가 색에 곱해집니다. 노드 에디터(조명)에서 편집하세요.'))] : button(t('Use Nodes', '노드 사용'), () => app.op('light.use_nodes'), { className: 'block', icon: 'ed-node', testid: 'light-use-nodes' }),
        ], { icon: 'light' })];
      case 'LIGHT_PROBE': {
        for (const [k, v] of Object.entries(probeData(d))) d[k] ??= v;
        const clip = () => [num(d, 'clipStart', t('Clip Start', '클립 시작'), { step: 0.01, min: 0.0001, suffix: ' m' }), num(d, 'clipEnd', t('Clip End', '클립 끝'), { step: 10, min: 0.001, suffix: ' m' })];
        if (d.kind === 'PLANE') {
          return [panel('d-probe', t('Plane Probe', '평면 프로브'), [
            num(d, 'distance', t('Distance', '거리'), { step: 0.05, min: 0, suffix: ' m' }),
            num(d, 'falloff', t('Falloff', '감쇠'), { step: 0.05, min: 0, max: 1 }),
            num(d, 'clipOffset', t('Clip Offset', '클립 오프셋'), { step: 0.001, min: -10, max: 10, suffix: ' m' }),
            num(d, 'fadeStart', t('Fade from Angle', '흐려지기 시작 각도'), { step: 1, min: 0, max: 90, suffix: '°' }),
            num(d, 'fadeEnd', t('Gone at Angle', '사라지는 각도'), { step: 1, min: 0, max: 90, suffix: '°' }),
          ], { icon: 'prim-plane' })];
        }
        if (d.kind === 'SPHERE') {
          return [panel('d-probe', t('Sphere Probe', '구 프로브'), [
            sel(d, 'influence', ['ELLIPSOID', 'BOX'], t('Influence', '영향 모양')),
            num(d, 'distance', t('Distance', '거리'), { step: 0.1, min: 0 }),
            num(d, 'falloff', t('Falloff', '감쇠'), { step: 0.05, min: 0, max: 1 }),
            num(d, 'intensity', t('Intensity', '세기'), { step: 0.1, min: 0 }),
            ...clip(),
          ], { icon: 'prim-sphere' }),
          panel('d-probe-parallax', t('Parallax', '시차'), [
            opens(d, 'customParallax', t('Own Parallax Shape', '시차 모양 따로 지정')),
            d.customParallax ? [sel(d, 'parallax', ['ELLIPSOID', 'BOX'], t('Shape', '모양')), num(d, 'parallaxDistance', t('Distance', '거리'), { step: 0.1, min: 0.0001, testid: 'prop-parallaxDistance' })] : null,
          ])];
        }
        const baked = probeBake(d);
        return [panel('d-probe', t('Volume Probe', '볼륨 프로브'), [
          num(d, 'intensity', t('Intensity', '세기'), { step: 0.1, min: 0 }),
          num(d, 'falloff', t('Falloff', '감쇠'), { step: 0.05, min: 0, max: 1 }),
          num(d, 'normalBias', t('Normal Bias', '노멀 바이어스'), { step: 0.05, min: 0, max: 2 }),
          num(d, 'facing', t('Facing Bias', '방향 바이어스'), { step: 0.05, min: 0, max: 1 }),
          num(d, 'validity', t('Validity Threshold', '유효 임계값'), { step: 0.05, min: 0, max: 1 }),
        ], { icon: 'lattice' }),
        panel('d-probe-bake', t('Bake', '베이크'), [
          h('div', { className: 'note-line', dataset: { testid: 'probe-baked' } }, baked ? t(`Baked: ${baked.res.join(' × ')} points`, `베이크됨: ${baked.res.join(' × ')} 점`) : t('Not baked', '베이크 안 됨')),
          h('div', { className: 'note-line' }, t('Resolution', '해상도')),
          vecField({ value: [...d.resolution], step: 1, min: 1, max: 64, testid: 'prop-resolution', onChange: (next, final) => { d.resolution = next.map((n) => Math.max(1, Math.min(64, Math.round(n)))); app.changed(t('Resolution', '해상도'), final); } }),
          num(d, 'bounces', t('Light Bounces', '빛 반사 횟수'), { int: true, step: 1, min: 0, max: 8 }),
          num(d, 'captureSize', t('Capture Size', '캡처 크기'), { int: true, step: 4, min: 4, max: 64, suffix: ' px' }),
          chk(d, 'captureWorld', t('Capture World', '월드 포함')),
          ...clip(),
          button(t('Bake Light', '빛 베이크'), () => app.op('object.lightprobe_cache_bake', { subset: 'ACTIVE' }), { icon: 'render', className: 'block', testid: 'probe-bake' }),
          button(t('Bake All Volumes', '모든 볼륨 베이크'), () => app.op('object.lightprobe_cache_bake', { subset: 'ALL' }), { icon: 'render', className: 'block', testid: 'probe-bake-all' }),
          button(t('Delete Baked Light', '베이크한 빛 지우기'), () => app.op('object.lightprobe_cache_free', { subset: 'ACTIVE' }), { icon: 'delete', className: 'block', testid: 'probe-free', disabled: !baked }),
        ], { icon: 'render' })];
      }
      case 'CAMERA':
        return [...[cameraPanels(app, d, { num, chk, pick, vec })].flat(), tools.cameraStereoPanel(d)];
      case 'EMPTY':
        return tools.emptyPanels(d);
      case 'SPEAKER':
        return tools.speakerPanels(d);
      case 'VOLUME':
        return volumePanels(app, obj);
      case 'SURFACE':
        return [panel('d-surface', t('NURBS Surface', 'NURBS 서피스'), [num(d, 'resolutionU', t('Resolution U', '해상도 U'), { int: true, step: 1, min: 1, max: 128 }), num(d, 'resolutionV', t('Resolution V', '해상도 V'), { int: true, step: 1, min: 1, max: 128 }), num(d, 'orderU', t('Order U', '차수 U'), { int: true, step: 1, min: 2, max: 6 }), num(d, 'orderV', t('Order V', '차수 V'), { int: true, step: 1, min: 2, max: 6 }), chk(d, 'cyclicU', t('Cyclic U', '순환 U')), chk(d, 'cyclicV', t('Cyclic V', '순환 V')),
          // Surfaces that say how their knots are; the others always reach their ends.
          ...(d.endpointU != null ? [chk(d, 'endpointU', t('Reach the Ends U', '끝까지 닿기 U')), chk(d, 'endpointV', t('Reach the Ends V', '끝까지 닿기 V')), chk(d, 'bezierU', t('Bézier Patches U', '베지어 조각 U')), chk(d, 'bezierV', t('Bézier Patches V', '베지어 조각 V'))] : [])], { icon: 'curve' }), trimsPanel(app, obj)];
      case 'CURVE': {
        const flat = d.dimensions === '2D';
        const measures = [['RESOLUTION', t('By points', '점 기준')], ['SEGMENTS', t('By segments', '구간 기준')], ['SPLINE', t('By length', '길이 기준')]];
        return [
          panel('d-curve', t('Geometry', '지오메트리'), [
            pick(d, 'dimensions', '3D', [['3D', '3D'], ['2D', '2D']], t('Dimensions', '차원')),
            num(d, 'resolution', t('Resolution', '해상도'), { int: true, step: 1, min: 1, max: 128 }),
            flat ? fillRow(d, 'FULL') : pick(d, 'twist', 'MINIMUM', [['MINIMUM', t('Minimum', '최소')], ['Z_UP', t('Z Up', 'Z 위로')], ['TANGENT', t('Tangent', '탄젠트')]], t('Twist', '비틀림')),
            flat ? null : num(d, 'twistSmooth', t('Twist Smoothing', '비틀림 고르게'), { step: 0.5, min: 0, max: 100, def: 0 }),
            num(d, 'offset', t('Offset', '오프셋'), { step: 0.01, def: 0 }), num(d, 'extrude', t('Extrude', '두께'), { step: 0.05, min: 0, def: 0 }),
            num(d, 'bevelDepth', t('Bevel Depth', '베벨 깊이'), { step: 0.01, min: 0 }), num(d, 'bevelResolution', t('Bevel Resolution', '베벨 해상도'), { int: true, step: 1, min: 0, max: 32, def: 4 }),
            flat ? null : pick(d, 'fillMode', 'FULL', [['FULL', t('Full', '전체')], ['HALF', t('Half', '절반')], ['FRONT', t('Front', '앞면')], ['BACK', t('Back', '뒷면')]], t('Bevel Part', '베벨 부분')),
            ...bevelShape(d, 4),
            chk(d, 'fillCaps', t('Fill Caps', '끝 막기')),
            pick(d, 'bevelObject', null, objectChoices('CURVE'), t('Bevel Object', '베벨 오브젝트')), pick(d, 'taperObject', null, objectChoices('CURVE'), t('Taper Object', '테이퍼 오브젝트')),
            d.taperObject ? pick(d, 'taperRadius', 'OVERRIDE', [['OVERRIDE', t('Replace', '대신하기')], ['MULTIPLY', t('Multiply', '곱하기')], ['ADD', t('Add', '더하기')]], t('Taper Radius', '테이퍼 반지름')) : null,
            d.taperObject ? pick(d, 'taperRange', 'WHOLE', [['WHOLE', t('Whole curve', '커브 전체')], ['PART', t('The part shown', '보이는 부분')]], t('Taper Range', '테이퍼 범위')) : null,
          ], { icon: 'curve' }),
          panel('d-curve-part', t('Start and End', '시작과 끝'), [
            num(d, 'bevelStart', t('Start', '시작'), { step: 0.05, min: 0, max: 1, def: 0 }), num(d, 'bevelEnd', t('End', '끝'), { step: 0.05, min: 0, max: 1, def: 1 }),
            pick(d, 'bevelStartBy', 'RESOLUTION', measures, t('Start Measured', '시작 기준')), pick(d, 'bevelEndBy', 'RESOLUTION', measures, t('End Measured', '끝 기준')),
          ], { closed: !(d.bevelStart > 0 || (d.bevelEnd ?? 1) < 1) }),
          // What objects that go along this curve, or are bent by it, take from it.
          panel('d-curve-path', t('As a Path', '경로로 쓸 때'), [
            given(d, 'pathRadius', true, t('Use Radius', '반지름 적용')), given(d, 'pathStretch', false, t('Stretch to Length', '길이에 맞춰 늘이기')), given(d, 'pathBounds', false, t('Start at the Shape\'s Edge', '모양의 끝에서 시작')),
          ], { closed: true }),
        ];
      }
      case 'TEXT':
        return [panel('d-text', t('Text', '텍스트'), [txt(d, 'body', t('Text', '내용')), app.fontPicker(d), h('div', { className: 'note-line' }, t('Press Shift+Enter in the box above for a new line: type \\n.', '위 칸에 \\n 을 쓰면 줄을 바꿉니다.')), num(d, 'size', t('Size', '크기'), { step: 0.1, min: 0.01 }), num(d, 'extrude', t('Extrude', '두께'), { step: 0.05, min: 0 }), num(d, 'spacing', t('Letter Gap', '글자 간격'), { step: 0.01, def: 0 }), num(d, 'lineHeight', t('Line Height', '줄 간격'), { step: 0.05, min: 0.1 }), pick(d, 'align', 'LEFT', [['LEFT', t('Left', '왼쪽')], ['CENTER', t('Center', '가운데')], ['RIGHT', t('Right', '오른쪽')], ['JUSTIFY', t('Justify', '양쪽')], ['FLUSH', t('Flush', '글자까지 양쪽')]], t('Align', '정렬')),
          pick(d, 'alignY', 'TOP_BASELINE', [['TOP_BASELINE', t('First baseline', '첫 줄 기준선')], ['TOP', t('Top', '위')], ['CENTER', t('Middle', '중간')], ['BOTTOM', t('Bottom', '아래')], ['BOTTOM_BASELINE', t('Last baseline', '마지막 줄 기준선')]], t('Vertical Align', '세로 정렬')),
          h('div', { className: 'note-line' }, t('The bundled typeface has Latin letters only.', '내장 글꼴은 라틴 문자만 지원합니다.'))], { icon: 'text' }),
        panel('d-text-geo', t('Geometry', '지오메트리'), [
          num(d, 'outline', t('Offset', '오프셋'), { step: 0.01, def: 0 }), num(d, 'bevelDepth', t('Bevel Depth', '베벨 깊이'), { step: 0.01, min: 0, def: 0 }), num(d, 'bevelResolution', t('Bevel Resolution', '베벨 해상도'), { int: true, step: 1, min: 0, max: 32, def: 0 }),
          ...bevelShape(d, 0),
          num(d, 'resolution', t('Resolution', '해상도'), { int: true, step: 1, min: 1, max: 64, def: 8 }), fillRow(d, 'HALF'),
        ], { closed: !(d.bevelDepth > 0) }),
        panel('d-text-space', t('Spacing and Path', '간격과 경로'), [
          num(d, 'characterSpacing', t('Character Width', '글자 폭'), { step: 0.05, min: 0, def: 1 }), num(d, 'wordSpacing', t('Word Spacing', '낱말 간격'), { step: 0.05, min: 0, def: 1 }), num(d, 'shear', t('Shear', '기울임'), { step: 0.05, min: -1, max: 1, def: 0 }),
          ...[0, 1].map((k) => num({ get [k]() { return d.offset?.[k] ?? 0; }, set [k](v) { d.offset = [d.offset?.[0] ?? 0, d.offset?.[1] ?? 0]; d.offset[k] = v; } }, k, `${t('Offset', '오프셋')} ${'XY'[k]}`, { step: 0.05, def: 0, testid: `prop-text-offset-${'xy'[k]}` })),
          pick(d, 'metrics', '', [['', t('Em square', '글꼴 사각형')], ['BOX', t('Tallest letter box', '가장 높은 글자 상자')]], t('Size Measured by', '크기 기준')),
          pick(d, 'onCurve', null, objectChoices('CURVE'), t('Text on Curve', '커브 위 글자')),
        ], { closed: !d.onCurve }),
        panel('d-text-style', t('Letter Styles', '글자 스타일'), [
          app.fontPicker(d, 'fontBold', t('Bold Font', '굵은 글꼴')), app.fontPicker(d, 'fontItalic', t('Italic Font', '기울임 글꼴')), app.fontPicker(d, 'fontBoldItalic', t('Bold Italic Font', '굵은 기울임 글꼴')),
          num(d, 'smallCapsScale', t('Small Caps Size', '작은 대문자 크기'), { step: 0.05, min: 0, max: 1, def: 0.75 }), num(d, 'underlinePosition', t('Underline Position', '밑줄 위치'), { step: 0.01, min: -0.2, max: 0.8, def: 0 }), num(d, 'underlineHeight', t('Underline Thickness', '밑줄 두께'), { step: 0.01, min: 0, max: 0.8, def: 0.05 }),
        ], { closed: !d.chars }),
        panel('d-text-box', t('Text Box', '글상자'), d.boxes?.length ? [
          pick(d, 'overflow', 'NONE', TEXT_OVERFLOWS(), t('Overflow', '넘칠 때')),
          ...d.boxes.map((b, i) => h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name' }, `${t('Box', '상자')} ${i + 1}`), button(t('Remove', '제거'), () => { if (d.boxes.length > 1) { d.boxes.splice(i, 1); d.activeBox = Math.min(d.activeBox ?? 0, d.boxes.length - 1); } else { d.box = null; delete d.boxes; } app.changed('Text Box', true); }, { icon: 'remove', testid: `textbox-remove-${i}` })),
            num(b, 'x', 'X', { step: 0.1, testid: `textbox-${i}-x` }), num(b, 'y', 'Y', { step: 0.1, testid: `textbox-${i}-y` }), num(b, 'width', t('Width', '너비'), { step: 0.1, min: 0, testid: `textbox-${i}-width` }), num(b, 'height', t('Height', '높이'), { step: 0.1, min: 0, testid: `textbox-${i}-height` }))),
          button(t('Add Text Box', '텍스트 상자 추가'), () => { const last = d.boxes.at(-1); d.boxes.push({ ...last, x: last.x + last.width + 0.5 }); app.changed('Text Box', true); }, { icon: 'add', className: 'block', testid: 'textbox-add' }),
        ] : [
          ...(d.box ? [pick(d, 'overflow', 'NONE', TEXT_OVERFLOWS(), t('Overflow', '넘칠 때')), button(t('Add Text Box', '텍스트 상자 추가'), () => { d.boxes = [{ ...d.box }, { ...d.box, x: d.box.x + d.box.width + 0.5 }]; app.changed('Text Box', true); }, { icon: 'add', className: 'block', testid: 'textbox-add' })] : []),
          toggle({ value: Boolean(d.box), label: t('Wrap in a Box', '상자 안에서 줄바꿈'), testid: 'prop-textbox', onChange: (v) => { d.box = v ? { x: 0, y: 0, width: 4, height: 0 } : null; app.changed('Text Box', true); } }),
          ...(d.box ? [num(d.box, 'x', 'X', { step: 0.1 }), num(d.box, 'y', 'Y', { step: 0.1 }), num(d.box, 'width', t('Width', '너비'), { step: 0.1, min: 0 }), num(d.box, 'height', t('Height', '높이'), { step: 0.1, min: 0 })] : []),
        ], { closed: !d.box && !d.boxes })];
      case 'META':
        return [panel('d-meta', t('Metaball', '메타볼'), [
          num(d, 'threshold', t('Threshold', '임계값'), { step: 0.05, min: 0.01 }), num(d, 'resolution', t('Resolution', '해상도'), { step: 0.01, min: 0.03 }),
          ...d.elements.map((e, i) => h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name' }, `${t('Element', '요소')} ${i + 1}`)), pick(e, 'kind', 'BALL', [['BALL', t('Ball', '공')], ['CAPSULE', t('Capsule', '캡슐')], ['PLANE', t('Plane', '평면')], ['ELLIPSOID', t('Ellipsoid', '타원체')], ['CUBE', t('Cube', '정육면체')]], t('Shape', '모양'), (v) => { if (v !== 'BALL') e.size ??= [1, 1, 1]; }), num(e, 'radius', t('Radius', '반지름'), { step: 0.05, min: 0.01 }), num(e, 'stiffness', t('Stiffness', '강성'), { step: 0.1, min: 0, max: 10, def: 2 }), ...(e.kind && e.kind !== 'BALL' ? vec(e, 'size', t('Size', '크기')) : []), chk(e, 'negative', t('Negative', '깎아 내기')), ...vec(e, 'co', t('Location', '위치')))),
          button(t('Add Element', '요소 추가'), () => { d.elements.push({ co: [d.elements.length * 1.2, 0, 0], radius: 1, stiffness: 2 }); app.changed('Add Element', true); }, { icon: 'add', className: 'block' }),
        ], { icon: 'meta' })];
      case 'ARMATURE':
        return rigs.dataPanels(obj, (b, i) => [
          ...(b.constraints ?? []).map((c, index) => panel(`bone-${i}-con-${index}`, nameOf(BONE_CONSTRAINTS[c.type]), [chk(c, 'enabled', t('Enabled', '켜기')), ...constraintRows(c, BONE_CONSTRAINTS[c.type], index, i)], { icon: 'constraint', actions: h('button', { type: 'button', className: 'icon-btn', dataset: { testid: `bone-con-remove-${i}-${index}` }, onClick: () => app.op('pose.constraint_remove', { bone: i, index }) }, icon('close', 12)) })),
          button(t('Add Bone Constraint', '본 컨스트레인트 추가'), (e) => openMenuBelow(e.currentTarget, Object.entries(BONE_CONSTRAINTS).map(([type, spec]) => ({ label: nameOf(spec), onClick: () => app.op('pose.constraint_add', { bone: i, type }) }))), { icon: 'add', className: 'block', testid: `bone-con-add-${i}` }),
        ]);
      case 'LATTICE':
        return [panel('d-lat', t('Lattice', '래티스'), [...['U', 'V', 'W'].map((side, a) => row(`${t('Interpolation', '보간')} ${side}`, select({
          value: d.kinds?.[a] ?? '', testid: `prop-lattice-${side}`,
          options: [['', t('Linear, inside only', '선형, 안쪽만')], ['KEY_LINEAR', t('Linear', '선형')], ['KEY_CARDINAL', t('Cardinal', '카디널')], ['KEY_CATMULL_ROM', t('Catmull-Rom', '캣멀롬')], ['KEY_BSPLINE', t('B-Spline', 'B-스플라인')]],
          // The plain kind is one for the whole lattice; another on one side starts the others as linear.
          onChange: (v) => { if (!v) delete d.kinds; else d.kinds = Object.assign([...(d.kinds ?? ['KEY_LINEAR', 'KEY_LINEAR', 'KEY_LINEAR'])], { [a]: v }); app.changed('Lattice Interpolation', true); },
        }))), ...(d.points.length > 27 ? [] : d.points).map((p, i) => h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, `${t('Point', '점')} ${i + 1}`), vecField({ value: [...p], onChange: (next, final) => { d.points[i] = next; app.changed('Lattice', final); } })))], { icon: 'lattice' })];
      case 'GPENCIL':
        return [layerPanel(app, obj), (() => {
          const l = d.activeGroup ? null : d.layers[d.activeLayer];
          if (!l) return null;
          l.thickness ??= 1; l.opacity ??= 1; l.fill ??= false; l.fillColor ??= [0.5, 0.5, 0.5]; l.keyed ??= false;
          return [panel('d-gp-layer', t('Active Layer', '활성 레이어'), [
            row(t('Color', '색'), colorField({ value: l.color,onChange: (v, final) => { l.color = v; app.changed('Color', final); } })),
            num(l, 'thickness', t('Thickness', '두께'), { step: 0.1, min: 0 }),
            num(l, 'opacity', t('Opacity', '불투명도'), { step: 0.05, min: 0, max: 1 }),
            layerBlendRow(app, l),
            chk(l, 'fill', t('Fill', '채우기')),
            row(t('Fill Color', '채우기 색'), colorField({ value: l.fillColor, onChange: (v, final) => { l.fillColor = v; app.changed('Fill Color', final); } })),
            chk(l, 'keyed', t('Hold Drawings per Frame', '프레임별 그림 유지')),
          ], { icon: 'gpencil' }), ...layerMorePanels(app, obj, l), ...layerLookPanels(app, l, root)];
        })(), ghostPanel(app, obj), drawingGroupPanel(app, obj), panel('d-gp-tools', t('Strokes', '스트로크'), [
          (d.tool ??= 'DRAW', sel(d, 'tool', ['DRAW', 'ERASE', 'FILL', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT'], t('Tool', '도구'))),
          ...(['FILL', 'VERTEX_PAINT'].includes(d.tool) ? [(d.brushColor ??= [0.8, 0.2, 0.1], row(t('Color', '색'), colorField({ value: d.brushColor, testid: 'gp-brush-color', onChange: (v, final) => { d.brushColor = v; app.changed('Color', final); } })))] : []),
          ...(d.tool === 'FILL' ? [(d.fillGap ??= 0.05, num(d, 'fillGap', t('Close Gaps', '틈 메우기'), { step: 0.01, min: 0 })), h('div', { className: 'note-line' }, t('Click inside an outline in Draw mode to fill it.', '그리기 모드에서 윤곽선 안을 누르면 채워집니다.'))] : []),
          ...(['VERTEX_PAINT', 'WEIGHT_PAINT'].includes(d.tool) ? [(d.sculptRadius ??= 0.3, num(d, 'sculptRadius', t('Radius', '반지름'), { step: 0.05, min: 0.01 })), (d.sculptStrength ??= 0.5, num(d, 'sculptStrength', t('Strength', '세기'), { step: 0.05, min: 0, max: 1 }))] : []),
          ...(d.tool === 'VERTEX_PAINT' ? [(d.paintMode ??= 'DRAW', sel(d, 'paintMode', ['DRAW', 'BLUR', 'ERASE'], t('Mode', '방식')))] : []),
          ...(d.tool === 'WEIGHT_PAINT' ? [(d.paintGroup ??= 'Group', txt(d, 'paintGroup', t('Group', '그룹'))), (d.paintWeight ??= 1, num(d, 'paintWeight', t('Weight', '가중치'), { step: 0.05, min: 0, max: 1 }))] : []),
          ...(d.tool === 'SCULPT' ? [
            (d.sculptTool ??= 'SMOOTH', sel(d, 'sculptTool', GP_SCULPT_TOOLS, t('Brush', '브러시'))),
            (d.sculptRadius ??= 0.3, num(d, 'sculptRadius', t('Radius', '반지름'), { step: 0.05, min: 0.01 })),
            (d.sculptStrength ??= 0.5, num(d, 'sculptStrength', t('Strength', '세기'), { step: 0.05, min: 0, max: 1 })),
            (d.sculptInvert ??= false, chk(d, 'sculptInvert', t('Invert', '반대로'))),
            h('div', { className: 'note-line' }, t('Drag over strokes in Draw mode to sculpt them.', '그리기 모드에서 스트로크 위를 끌면 다듬어집니다.')),
          ] : []),
          button(t('Smooth', '부드럽게'), () => app.op('gpencil.stroke_smooth'), { className: 'block', testid: 'gp-smooth' }),
          button(t('Simplify', '단순화'), () => app.op('gpencil.stroke_simplify'), { className: 'block', testid: 'gp-simplify' }),
          button(t('Subdivide', '세분'), () => app.op('gpencil.stroke_subdivide'), { className: 'block', testid: 'gp-subdivide' }),
          button(t('Line Art from Camera', '카메라에서 본 선화'), () => app.op('gpencil.line_art'), { className: 'block', testid: 'gp-line-art' }),
          button(t('Convert to Mesh', '메시로 변환'), () => app.op('gpencil.convert'), { className: 'block', testid: 'gp-convert' }),
        ], { icon: 'gpencil' }), panel('d-gp-interp', t('Interpolate', '보간'), [
          (d.easing ??= 'LINEAR', sel(d, 'easing', GP_EASINGS, t('Easing', '가감속'))),
          button(t('Interpolate at Current Frame', '현재 프레임 보간'), () => app.op('gpencil.interpolate', { easing: d.easing }), { className: 'block', testid: 'gp-interpolate' }),
          button(t('Interpolate Sequence', '시퀀스 보간'), () => app.op('gpencil.interpolate_sequence', { easing: d.easing }), { className: 'block', testid: 'gp-interpolate-seq' }),
          h('div', { className: 'note-line' }, t('Between the drawings before and after the current frame, stroke by stroke in drawing order.', '현재 프레임 앞뒤의 그림 사이를, 그린 순서대로 스트로크끼리 잇습니다.')),
        ], { icon: 'gpencil' }), drawingModifiers(app, d, root)].flat().filter(Boolean);
      case 'CURVES': case 'POINTCLOUD': return [];
      default: return [emptyNote(t('This object has no data settings.', '이 오브젝트에는 데이터 설정이 없습니다.'))];
    }
  };
  const tabMaterial = (obj) => {
    const doc = app.doc;
    const drawing = obj.type === 'GPENCIL';
    if (drawing) state.slot = obj.data.activeMaterial ?? 0;
    state.slot = Math.min(state.slot, Math.max(0, obj.materials.length - 1));
    const slot = state.slot;
    const mat = getMaterial(doc, obj.materials[slot]);
    const list = [h('div', { className: 'slot-list', dataset: { testid: 'material-slots' } }, obj.materials.map((id, i) => {
      const m = getMaterial(doc, id);
      return h('div', { className: `slot${i === slot ? ' on' : ''}`, onClick: () => { state.slot = i; if (drawing) { obj.data.activeMaterial = i; app.commitSelection(); } update(); } }, icon('material', 13), h('span', { className: 'name' }, m?.name ?? t('(empty)', '(비어 있음)')), drawing && m?.gp?.lock ? icon('lock', 12) : null, drawing && m?.gp?.hide ? icon('eye-off', 12) : null);
    }))];
    list.push(h('div', { className: 'btn-row' },
      button('', () => app.op('object.material_slot_add'), { icon: 'add', title: t('Add Slot', '슬롯 추가'), testid: 'slot-add' }),
      button('', () => { app.op('object.material_slot_remove', { index: slot }); }, { icon: 'remove', title: t('Remove Slot', '슬롯 제거'), disabled: !obj.materials.length }),
      button(t('Assign', '지정'), () => app.op('object.material_slot_assign', { slot }), { disabled: !app.canRun('object.material_slot_assign') })));
    list.push(tools.materialTools(slot));
    list.push(row(t('Material', '재질'), select({ value: obj.materials[slot] ?? '', options: [['', t('(none)', '(없음)')], ...doc.materials.map((m) => [m.id, m.name])], testid: 'material-pick', onChange: (v) => { if (!obj.materials.length) obj.materials.push(v || null); else obj.materials[slot] = v || null; app.changed('Assign Material', true); } })));
    list.push(button(t('New Material', '새 재질'), () => { app.ctx.activeSlot = slot; app.op('material.new'); }, { icon: 'add', className: 'block', testid: 'material-new' }));
    if (drawing) list.push(...strokeMaterialTools(app, obj), mat ? presetRow(app, 'drawingMaterial') : null, ...(mat ? strokeMaterialPanels(app, mat, root) : []));
    if (mat) {
      list.push(panel('m-surface', t('Surface', '표면'), [
        txt(mat, 'name', t('Name', '이름')),
        mat.useNodes ? h('div', { className: 'note-line' }, t('Uses a node tree: edit it in the Shading workspace.', '노드 트리를 사용합니다. 셰이딩 워크스페이스에서 편집하세요.')) : button(t('Use Nodes', '노드 사용'), () => app.op('material.use_nodes'), { className: 'block', testid: 'material-use-nodes' }),
        mat.useNodes ? null : [
          col(mat, 'baseColor', t('Base Color', '기본 색')),
          num(mat, 'metallic', t('Metallic', '금속성'), { step: 0.05, min: 0, max: 1 }),
          num(mat, 'roughness', t('Roughness', '거칠기'), { step: 0.05, min: 0, max: 1, testid: 'prop-roughness' }),
          num(mat, 'specular', t('Specular', '반사'), { step: 0.05, min: 0, max: 1 }),
          num(mat, 'ior', t('IOR', '굴절률'), { step: 0.01, min: 1 }),
          num(mat, 'transmission', t('Transmission', '투과'), { step: 0.05, min: 0, max: 1 }),
          num(mat, 'alpha', t('Alpha', '알파'), { step: 0.05, min: 0, max: 1 }),
          col(mat, 'emission', t('Emission', '방출')),
          num(mat, 'emissionStrength', t('Emission Strength', '방출 강도'), { step: 0.1, min: 0 }),
          h('div', { className: 'btn-row' }, button(t('Key Roughness', '거칠기 키'), () => { insertKey(mat, 'roughness', doc.frame); app.changed('Keyframe', true); }, { icon: 'keyframe' })),
        ],
        pick(mat, 'emissionSampling', 'AUTO', GLOW_SAMPLING.map(([id, en, ko]) => [id, t(en, ko)]), t('Emission Sampling', '방출 샘플링')),
      ], { icon: 'material' }));
      if (!mat.useNodes) {
        for (const [k, v] of Object.entries(SURFACE_EXTRAS)) mat[k] ??= structuredClone(v);
        const share = (key, label) => num(mat, key, label, { step: 0.05, min: 0, max: 1 });
        list.push(panel('m-coat', t('Coat', '코트'), [share('coat', t('Weight', '세기')), share('coatRoughness', t('Roughness', '거칠기')), num(mat, 'coatIor', t('IOR', '굴절률'), { step: 0.01, min: 1 }), col(mat, 'coatTint', t('Tint', '색조'))], { closed: !mat.coat }));
        list.push(panel('m-sheen', t('Sheen', '시언(천의 결)'), [share('sheen', t('Weight', '세기')), share('sheenRoughness', t('Roughness', '거칠기')), col(mat, 'sheenTint', t('Tint', '색조'))], { closed: !mat.sheen }));
        list.push(panel('m-sss', t('Subsurface', '표면 아래 산란'), [share('subsurface', t('Weight', '세기')), ...vec(mat, 'subsurfaceRadius', t('Radius (RGB)', '반경 (RGB)')), num(mat, 'subsurfaceScale', t('Scale', '배율'), { step: 0.01, min: 0 })], { closed: !mat.subsurface }));
        list.push(panel('m-aniso', t('Anisotropic and Translucent', '이방성과 반투명'), [share('anisotropic', t('Anisotropic', '이방성')), share('anisotropicRotation', t('Rotation', '회전')), share('translucent', t('Translucent', '반투명'))], { closed: !(mat.anisotropic || mat.translucent) }));
      }
      list.push(panel('m-viewport', t('Surface in the Viewport', '뷰포트의 표면'), [
        row(t('Render Method', '렌더 방식'), select({ value: mat.renderMethod ?? 'BLENDED', options: ['DITHERED', 'BLENDED'], testid: 'prop-renderMethod', onChange: (v) => { mat.renderMethod = v; app.changed(t('Render Method', '렌더 방식'), true); } })),
        chk(mat, 'backfaceCulling', t('Backface Culling', '뒷면 숨기기')), ...((mat.renderMethod ?? 'BLENDED') === 'BLENDED' ? [chk(mat, 'showBack', t('Show Backside', '투명한 뒷면 보이기'))] : []),
      ], { closed: true, icon: 'eye' }));
      list.push(materialLinePanel(mat, { num, col }), materialLineArtPanel(app, mat, root));
    }
    return list;
  };

  function build() {
    const doc = app.doc;
    const obj = activeObject(doc);
    const usable = (id) => {
      if (NEEDS_OBJECT.has(id) && !obj) return false;
      if (id === 'effects' && obj.type !== 'GPENCIL') return false;
      if (NEEDS_MESH.has(id) && obj?.type !== 'MESH' && !(id === 'physics' && obj)) return false;
      if (NEEDS_GEOMETRY.has(id) && !GEOMETRY_TYPES.has(obj?.type) && obj?.type !== 'VOLUME' && !(['modifiers', 'material'].includes(id) && obj?.type === 'GPENCIL')) return false;
      return true;
    };
    if (!usable(state.tab)) state.tab = obj ? 'object' : 'scene';
    tabsEl.replaceChildren(...TABS.map((tab) => {
      if (!tab) return h('div', { className: 'props-tab-gap' });
      const [id, name, en, ko] = tab;
      if (!usable(id)) return null;
      return h('button', { type: 'button', className: `props-tab${state.tab === id ? ' on' : ''}`, title: t(en, ko), dataset: { testid: `tab-${id}` }, onClick: () => { state.tab = id; update(); } }, icon(name, 15));
    }).filter(Boolean));
    const crumb = NEEDS_OBJECT.has(state.tab) && obj ? h('div', { className: 'crumb' }, icon('object', 13), h('b', null, obj.name)) : null;
    const body = {
      render: tabRender, output: tabOutput, viewlayer: tabViewLayer, scene: tabScene, world: tabWorld, collection: () => app.collectionTab(), texture: () => textureTab(app, state),
      object: () => tabObject(obj), modifiers: () => tabModifiers(obj), particles: () => tabParticles(obj), physics: () => tabPhysics(obj), constraints: () => tabConstraints(obj), effects: () => effectsPanel(app, obj, { num, chk, sel, pick }), data: () => { const more = valuePanels(app, obj); return [more.before, tabData(obj), more.after]; }, material: () => tabMaterial(obj),
    }[state.tab]();
    const scroll = content.scrollTop;
    const tabInfo = TABS.find((x) => x && x[0] === state.tab);
    const search = h('input', { className: 'props-search', type: 'search', placeholder: t('Search settings', '설정 검색'), value: state.search ?? '', dataset: { testid: 'props-search' }, onInput: (e) => { state.search = e.target.value; filterPanels(); }, onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') { state.search = ''; e.target.value = ''; filterPanels(); e.target.blur(); } } });
    const head = h('div', { className: 'props-head', dataset: { testid: 'props-head' } }, tabInfo ? icon(tabInfo[1], 14) : null, h('strong', null, tabInfo ? t(tabInfo[2], tabInfo[3]) : ''), search, pinButton(program, state));
    content.replaceChildren(...[head, crumb, ...body.flat(Infinity), ...ownPanels(app, state, obj), ...addonPanelSections(app, 'PROPERTIES', PROPERTIES_CONTEXT[state.tab] ?? state.tab)].filter(Boolean));
    filterPanels();
    markProperties(doc, content);
    content.scrollTop = scroll;
  }
  /** Keeps the panels and rows that match what was typed, opening folded panels that hold a match. */
  function filterPanels() {
    const query = (state.search ?? '').trim().toLowerCase();
    let shown = 0;
    for (const panelEl of content.querySelectorAll(':scope > .panel, :scope > section.panel')) {
      panelEl.classList.toggle('search-open', Boolean(query));
      const title = panelEl.querySelector('.panel-title')?.textContent.toLowerCase() ?? '';
      const rows = [...panelEl.querySelectorAll('.prop-row, .toggle')];
      if (!query || title.includes(query)) {
        panelEl.style.display = '';
        for (const row of rows) row.style.display = '';
        shown++;
        continue;
      }
      let any = false;
      for (const row of rows) { const hit = row.textContent.toLowerCase().includes(query); row.style.display = hit ? '' : 'none'; any ||= hit; }
      panelEl.style.display = any ? '' : 'none';
      if (any) shown++;
    }
    let none = content.querySelector('.props-none');
    if (query && !shown) { if (!none) content.append(h('div', { className: 'props-none', dataset: { testid: 'props-none' } }, t('Nothing on this tab matches.', '이 탭에 맞는 설정이 없습니다.'))); } else none?.remove();
  }
  function update() {
    if (app.widgetActive(root)) return;
    pins.within(build);
  }
  pins.within(build);
  const whole = servePanel(program, state, { el: root, content, pins, update });
  void animatable; void changed; void enumName; void openMenu;
  return { update, onKey: (e) => whole.onKey(e) || onKey(e), dispose() { root.remove(); }, api: { state, setTab: (id) => { state.tab = id; update(); } } };
}
