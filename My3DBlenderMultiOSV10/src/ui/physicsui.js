// The panels of fields, boid brains, hair by hand, fluids and paint brushes in the Properties editor, the hair brush of the 3D view, and the
// operators that write simulations to numbered files.
import { Vector3 } from 'three';
import { BOID_RELATIONS, BOID_RULES, BOID_WHEN, RULE_SETS } from '../core/boids.js';
import { activeObject, worldMatrix } from '../core/doc.js';
import { PAINT_FALLOFFS, PAINT_SOURCES, encodeGreyPNG, paintSequence } from '../core/dynpaint.js';
import { FALLOFF_SHAPES, FIELD_KINDS, FIELD_SHAPES, GUIDE_KINKS, TEXTURE_MODES, Z_DIRECTIONS, defaultFieldWeights, oldFieldTexture } from '../core/fields.js';
import { HAIR_BRUSHES, defaultHairBrush, hairDab, makeEditable } from '../core/hairedit.js';
import { encodePNG } from '../core/paint.js';
import { editedSystem, worldTree } from '../core/physicsops.js';
import { CLOUD_FORMATS, SEQUENCE_FORMATS, cloudSequence, meshSequence, particleSequence, zipFiles } from '../core/simexport.js';
import { FLUID_PARTICLES, GUIDE_MODES, simBaked } from '../core/simulation.js';
import { invoke, isTauri, saveBlobFile } from '../platform/native.js';
import { register } from '../core/ops.js';
import { progressDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenuBelow } from './menus.js';
import { textureRow } from './textureui.js';
import { button, colorField, numField, panel, row, select, toggle as widgetToggle } from './widgets.js';

/** A switch that gives up the focus when it is turned, so that the panel may show at once what it brought: panels wait for a focused field. */
export const toggle = (spec) => { const el = widgetToggle(spec); el.addEventListener('change', (e) => e.target.blur(), true); return el; };

const NAMES = {
  POINT: ['Point', '점'], LINE: ['Line', '선'], PLANE: ['Plane', '평면'], SURFACE: ['Surface', '표면'],
  SPHERE: ['Sphere', '구'], TUBE: ['Tube', '관'], CONE: ['Cone', '원뿔'], POWER: ['Plain Power (old files)', '거리 거듭제곱 (옛 파일)'],
  BOTH: ['Both Ways', '양쪽'], POSITIVE: ['+Z Only', '+Z 쪽만'], NEGATIVE: ['-Z Only', '-Z 쪽만'],
  CLOUDS: ['Clouds', '구름'], VORONOI: ['Voronoi', '보로노이'], WOOD: ['Bands', '줄무늬'], BLEND: ['Blend', '그러데이션'], IMAGE: ['Image', '이미지'],
  RGB: ['RGB', 'RGB'], GRADIENT: ['Gradient', '기울기'], CURL: ['Curl', '회전'], NONE: ['None', '없음'], RADIAL: ['Radial', '방사형'], WAVE: ['Wave', '물결'], BRAID: ['Braid', '땋기'], ROTATION: ['Rotation', '돌기'],
  PATH: ['Follow Path', '경로 따라가기'], FORCE: ['Push as a Force', '힘으로 밀기'],
  FUZZY: ['Fuzzy', '퍼지'], RANDOM: ['Random', '임의'], AVERAGE: ['Average', '평균'],
  ALWAYS: ['Always', '항상'], AFTER: ['After Seconds', '몇 초 뒤'], NEAR_GOAL: ['Near the Goal', '목표 가까이'], NEAR_ENEMY: ['Near an Enemy', '적 가까이'], LOW_HEALTH: ['Health Below', '체력이 낮을 때'], ON_LAND: ['On Land', '땅 위'], IN_AIR: ['In the Air', '공중'],
  NEUTRAL: ['Neutral', '중립'], FRIEND: ['Friend', '아군'], ENEMY: ['Enemy', '적'],
  LIQUID: ['Liquid', '액체'], SPRAY: ['Spray', '물보라'], FOAM: ['Foam', '거품'], BUBBLE: ['Bubbles', '기포'], ALL: ['All', '모두'],
  OVERRIDE: ['Override', '덮어쓰기'], MAXIMUM: ['Maximum', '더 빠른 쪽'], AVERAGED: ['Averaged', '평균'], EFFECTOR: ['Guide Objects', '가이드 오브젝트'], DOMAIN: ['Another Domain', '다른 도메인'],
  CLOSED: ['Closed', '막힘'], OPEN: ['Open', '열림'],
  BOX: ['Bounding Box (old files)', '감싸는 상자 (옛 파일)'], VOLUME: ['Mesh Volume', '메시 안쪽'], DISTANCE: ['Proximity', '가까운 곳'], VOLUME_DISTANCE: ['Volume and Proximity', '안쪽과 가까운 곳'], PARTICLES: ['Particle System', '파티클 시스템'],
  LINEAR: ['Linear', '선형'], SMOOTH: ['Smooth', '부드럽게'], CONSTANT: ['Constant', '일정'], RAMP: ['Color Ramp', '컬러 램프'],
};
const named = (ids) => ids.map((id) => [id, NAMES[id] ? t(...NAMES[id]) : enumName(id)]);

// ─────────────── panels

/** `ui`: the Properties editor's own field makers (num, chk, sel, txt, vec, objectChoices, bakeNote). */
export function createPhysicsPanels(app, ui) {
  const { num, chk, sel, txt, objectChoices } = ui;
  const pick = (target, key, label, options, testid = `prop-${key}`) => row(label, select({ value: target[key] ?? '', options, testid, onChange: (v) => { target[key] = v || null; app.changed(label, true); } }));
  const object = (target, key, label, kind = true, testid) => pick(target, key, label, objectChoices(kind), testid);
  const small = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 12));
  const note = (text) => h('div', { className: 'note-line' }, text);
  /** A switch with the number it switches on. */
  const limit = (f, use, key, label, opts) => [chk(f, use, label), f[use] ? num(f, key, t('Distance', '거리'), opts) : null];
  const fill = (target, values) => { for (const [k, v] of Object.entries(values)) target[k] ??= v; };

  /** What each kind of field goes by besides its strength. */
  const exactRows = (f) => [
    f.kind === 'DRAG' ? num(f, 'damping', t('Quadratic Drag', '제곱 저항'), { step: 0.1, min: 0 }) : null,
    ...(f.kind === 'HARMONIC' ? [num(f, 'damping', t('Damping', '감쇠'), { step: 0.1, min: 0, max: 10 }), num(f, 'size', t('Rest Length', '쉬는 길이'), { step: 0.1, min: 0, suffix: ' m' })] : []),
    ...(f.kind === 'TURBULENCE' ? [num(f, 'size', t('Size', '크기'), { step: 0.1, min: 0, suffix: ' m' }), chk(f, 'globalCoords', t('Global Coordinates', '전역 좌표'))] : []),
    ['DRAG', 'HARMONIC', 'BOID', 'FLUIDFLOW'].includes(f.kind) ? null : num(f, 'flow', t('Flow', '흐름'), { step: 0.1, def: 0 }),
    f.kind === 'FORCE' ? chk(f, 'gravityFalloff', t('Gravitation', '중력처럼 약해짐')) : null,
  ];
  const field = (obj) => {
    const f = obj.field;
    const curves = [['', t('(this object)', '(이 오브젝트)')], ...app.doc.objects.filter((o) => o.type === 'CURVE').map((o) => [o.id, o.name])];
    const guide = f.kind === 'GUIDE';
    const path = guide && f.guideMode === 'PATH';
    const domains = [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o.smoke || o.fluid).map((o) => [o.id, o.name])];
    const shown = { ...f, falloffShape: f.falloffShape ?? 'POWER', guideMode: f.guideMode ?? 'FORCE' };
    // What an old file does not say is shown as it behaves, and written only when it is changed.
    const choose = (key, label, ids, def) => row(label, select({ value: shown[key] ?? def, options: named(ids), testid: `prop-${key}`, onChange: (v) => { f[key] = v; app.changed(label, true); } }));
    const unit = { step: 0.1, min: 0, def: 0 };
    const shaped = shown.falloffShape !== 'POWER';
    const wide = shaped && shown.falloffShape !== 'SPHERE';
    return [panel('ph-field', t('Force Field', '역장'), [
      sel(f, 'kind', FIELD_KINDS), num(f, 'strength', f.exact && f.kind === 'DRAG' ? t('Linear Drag', '선형 저항') : null, { step: 0.5 }),
      guide ? choose('guideMode', t('Guide by', '이끄는 방식'), ['PATH', 'FORCE']) : choose('shape', t('Shape', '모양'), f.exact && f.kind === 'VORTEX' ? ['POINT', 'PLANE'] : FIELD_SHAPES, 'POINT'),
      ...(f.exact && !guide ? exactRows(f) : [
        f.kind === 'CHARGE' ? num(f, 'charge', null, { step: 0.5, def: 1 }) : null,
        ['HARMONIC', 'GUIDE'].includes(f.kind) && !path ? num(f, 'damping', null, { step: 0.05, min: 0, def: 0.1 }) : null,
        ['TURBULENCE', 'LENNARDJ'].includes(f.kind) || (f.kind === 'TEXTURE' && oldFieldTexture(f)) ? num(f, 'size', null, { step: 0.1, min: 0.001, def: 1 }) : null,
      ]),
      guide ? pick(f, 'curve', t('Curve', '커브'), curves, 'prop-guideCurve') : num(f, 'noise', t('Noise', '노이즈'), { step: 0.1, min: 0, def: 0 }),
      !guide && f.noise > 0 ? num(f, 'seed', null, { int: true, step: 1, min: 0, def: 1 }) : null,
      ...(f.kind === 'TEXTURE' ? [
        textureRow(app, f, 'texture', { more: oldFieldTexture(f) ? [[f.texture, `${enumName(f.texture)} (${t('old file', '옛 파일')})`]] : [] }),
        f.texture === 'IMAGE' ? pick(f, 'image', t('Image', '이미지'), [[null, t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], 'prop-fieldImage') : null,
        choose('textureMode', t('Texture Mode', '텍스처 방식'), TEXTURE_MODES, 'RGB'),
        f.textureMode === 'RGB' && oldFieldTexture(f) ? null : num(f, 'nabla', t('Nabla', '나블라'), { step: 0.005, min: 0.0001, def: 0.025 }),
        chk(f, 'objectCoords', t('Object Coordinates', '오브젝트 좌표')), chk(f, 'use2d', t('In 2D', '2D로')),
      ] : []),
      ...(f.kind === 'FLUIDFLOW' ? [pick(f, 'source', t('Domain', '도메인'), domains, 'prop-fieldSource'), num(f, 'flow', t('Flow Drag', '흐름 저항'), { step: 0.1, min: 0, def: 1 }), chk(f, 'useDensity', t('By Density', '밀도에 따라'))] : []),
      ...(path ? [
        num(f, 'guideFree', t('Free', '자유 구간'), { step: 0.05, min: 0, max: 1, def: 0 }), chk(f, 'guideAdditive', t('Additive', '움직임에 더하기')),
        num(f, 'guideClump', t('Clump', '뭉치기'), { step: 0.05, min: -1, max: 1, def: 0 }), num(f, 'guideClumpShape', t('Clump Shape', '뭉치는 모양'), { step: 0.05, min: -0.99, max: 0.99, def: 0 }),
        choose('guideKink', t('Kink', '꼬임'), GUIDE_KINKS, 'NONE'),
        ...((f.guideKink ?? 'NONE') === 'NONE' ? [] : [sel(f, 'guideKinkAxis', ['X', 'Y', 'Z'], t('Kink Axis', '꼬임 축')), num(f, 'guideKinkAmplitude', t('Amplitude', '진폭'), { step: 0.05, min: 0, def: 0.2 }), num(f, 'guideKinkFrequency', t('Frequency', '빈도'), { step: 0.5, def: 2 }), num(f, 'guideKinkShape', t('Kink Shape', '꼬임 모양'), { step: 0.05, min: -0.99, max: 0.99, def: 0 })]),
      ] : guide ? [num(f, 'guideMinDistance', null, { step: 0.1, min: 0, def: 0 }), num(f, 'guideFree', null, { step: 0.05, min: 0, max: 1, def: 0.5 })] : []),
    ]), panel('ph-field-falloff', t('Falloff', '감쇠'), [
      path ? null : choose('falloffShape', t('Falloff Shape', '감쇠 모양'), shaped ? FALLOFF_SHAPES : ['POWER', ...FALLOFF_SHAPES]),
      num(f, 'falloff', t('Power', '지수'), { step: 0.1, min: 0 }),
      ...(shaped || path ? [
        path ? null : choose('zDirection', t('Z Direction', 'Z 방향'), Z_DIRECTIONS, 'BOTH'),
        ...limit(f, 'useMin', 'minDistance', t('Minimum Distance', '최소 거리'), unit), ...limit(f, 'useMax', 'maxDistance', t('Maximum Distance', '최대 거리'), { ...unit, def: 10 }),
        ...(wide && !path ? [num(f, 'radialFalloff', shown.falloffShape === 'CONE' ? t('Angular Power', '각도 지수') : t('Radial Power', '반지름 지수'), unit),
          ...limit(f, 'useRadialMin', 'radialMin', shown.falloffShape === 'CONE' ? t('Minimum Angle', '최소 각도') : t('Minimum Radius', '최소 반지름'), unit), ...limit(f, 'useRadialMax', 'radialMax', shown.falloffShape === 'CONE' ? t('Maximum Angle', '최대 각도') : t('Maximum Radius', '최대 반지름'), { ...unit, def: 1 })] : []),
      ] : []),
      path ? null : chk(f, 'absorption', t('Absorption', '충돌체에 흡수')),
    ])];
  };

  /** How much each kind of field acts on something. `key` on the owner holds the weights. */
  const weights = (id, owner, { optional = false } = {}) => {
    if (!owner.fieldWeights && !optional) owner.fieldWeights = defaultFieldWeights();
    const w = owner.fieldWeights;
    const groups = [['', t('(all)', '(전체)')], ...(app.doc.collections ?? []).map((c) => [c.id ?? c, c.name ?? c])];
    return panel(`${id}-weights`, t('Field Weights', '역장 가중치'), [
      optional ? toggle({ value: Boolean(w), label: t('Fields Act on It', '역장이 작용함'), testid: 'prop-useFieldWeights', onChange: (v) => { owner.fieldWeights = v ? defaultFieldWeights() : null; app.changed('Field Weights', true); } }) : null,
      ...(w ? [pick(w, 'collection', t('Collection', '컬렉션'), groups, `${id}-weights-collection`), num(w, 'gravity', t('Gravity', '중력'), { step: 0.1, testid: `${id}-weight-gravity` }), num(w, 'all', t('All', '전체'), { step: 0.1, testid: `${id}-weight-all` }),
        ...FIELD_KINDS.filter((k) => k !== 'GUIDE' || id.startsWith('ps')).map((k) => num(w, k, enumName(k), { step: 0.1, def: 1, testid: `${id}-weight-${k}` }))] : []),
    ], { closed: true });
  };

  // ── boids
  const rule = (r, state, index, system, count) => {
    const move = (way) => app.op(`boid.rule_move_${way}`, { system, state, rule: index });
    const known = { object: () => object(r, 'object', r.type === 'AVOID' ? t('Avoid', '피할 것') : t('Object', '오브젝트'), true, `boid-${state}-${index}-object`), predict: () => chk(r, 'predict', t('Predict', '앞질러 보기')), fear: () => num(r, 'fear', t('Fear Factor', '두려움 기준'), { step: 0.1, min: 0 }), boids: () => chk(r, 'boids', t('Other Boids', '다른 보이드')), deflectors: () => chk(r, 'deflectors', t('Colliders', '충돌체')), lookAhead: () => num(r, 'lookAhead', t('Look Ahead', '내다보기'), { step: 0.1, min: 0.01, suffix: ' s' }), distance: () => num(r, 'distance', r.type === 'FIGHT' ? t('Fight Within', '싸움 거리') : t('Distance', '거리'), { step: 0.1, min: 0 }), queue: () => num(r, 'queue', t('Queue Size', '줄 길이'), { int: true, step: 1, min: 0 }), line: () => chk(r, 'line', t('In a Line', '한 줄로')), wander: () => num(r, 'wander', t('Wander', '방황'), { step: 0.05, min: 0, max: 1 }), level: () => num(r, 'level', t('Level', '수평'), { step: 0.05, min: 0, max: 1 }), speed: () => num(r, 'speed', t('Speed', '속도'), { step: 0.05, min: 0, max: 1 }), fleeDistance: () => num(r, 'fleeDistance', t('Flee Within', '도망 거리'), { step: 0.1, min: 0 }) };
    return panel(`boid-rule-${system}-${state}-${index}`, nameOf(BOID_RULES[r.type]), [
      ...Object.keys(BOID_RULES[r.type].props).map((k) => known[k]()), chk(r, 'inAir', t('In the Air', '공중에서')), chk(r, 'onLand', t('On Land', '땅에서')),
    ], { closed: true, actions: [small('up', t('Move up', '위로'), `boid-rule-up-${state}-${index}`, () => move('up'), index === 0), small('down', t('Move down', '아래로'), `boid-rule-down-${state}-${index}`, () => move('down'), index === count - 1), small('close', t('Remove', '제거'), `boid-rule-remove-${state}-${index}`, () => app.op('boid.rule_del', { system, state, rule: index }))] });
  };
  const boidState = (s, i, system, count) => panel(`boid-state-${system}-${i}`, s.name, [
    txt(s, 'name', t('Name', '이름')),
    i > 0 ? row(t('Takes Over', '바뀌는 때'), select({ value: s.when, options: named(BOID_WHEN), testid: `boid-when-${i}`, onChange: (v) => { s.when = v; app.changed('State', true); } })) : null,
    i > 0 && !['ALWAYS', 'ON_LAND', 'IN_AIR'].includes(s.when) ? num(s, 'value', { AFTER: t('Seconds', '초'), LOW_HEALTH: t('Health', '체력') }[s.when] ?? t('Distance', '거리'), { step: 0.1, min: 0 }) : null,
    row(t('Rules Are', '규칙 적용'), select({ value: s.ruleSet, options: named(RULE_SETS), testid: `boid-ruleset-${i}`, onChange: (v) => { s.ruleSet = v; app.changed('Rules', true); } })),
    s.ruleSet === 'FUZZY' ? num(s, 'fuzzy', t('Rule Fuzziness', '규칙 퍼지 정도'), { step: 0.05, min: 0, max: 1 }) : null,
    ...s.rules.map((r, k) => rule(r, i, k, system, s.rules.length)),
    button(t('Add Rule...', '규칙 추가...'), (e) => openMenuBelow(e.currentTarget, Object.entries(BOID_RULES).map(([type, r]) => ({ label: nameOf(r), testid: `boid-add-${type}`, onClick: () => app.op('boid.rule_add', { system, state: i, type }) }))), { icon: 'add', className: 'block', testid: `boid-rule-add-${i}` }),
  ], { actions: count > 1 ? [small('up', t('Move up', '위로'), `boid-state-up-${i}`, () => app.op('boid.state_move_up', { system, state: i }), i === 0), small('down', t('Move down', '아래로'), `boid-state-down-${i}`, () => app.op('boid.state_move_down', { system, state: i }), i === count - 1), small('close', t('Remove', '제거'), `boid-state-remove-${i}`, () => app.op('boid.state_del', { system, state: i }))] : null });
  const boids = (p, system) => {
    const on = toggle({ value: Boolean(p.boids), label: t('Rules and States', '규칙과 상태 쓰기'), testid: 'boid-brain', onChange: () => app.op('boid.rules_toggle', { system }) });
    const b = p.boids;
    if (!b) return [on];
    const pos = (key, label, step = 0.1) => num(b, key, label, { step, min: 0 });
    return [on,
      panel(`boid-move-${system}`, t('Movement', '움직임'), [
        chk(b, 'flight', t('Flies', '날기')), ...(b.flight ? [pos('airSpeedMax', t('Air Speed', '비행 속도'), 0.5), pos('airSpeedMin', t('Min Air Speed', '최소 비행 속도'), 0.1), pos('airAcc', t('Air Accel.', '비행 가속'), 0.05), pos('airTurn', t('Air Turning', '비행 회전'), 0.05), pos('airSpace', t('Air Space', '비행 간격'))] : []),
        chk(b, 'land', t('Walks', '걷기')), chk(b, 'climb', t('Climbs', '기어오르기')),
        ...(b.land || b.climb || !b.flight ? [pos('landSpeedMax', t('Land Speed', '걷는 속도'), 0.5), pos('landAcc', t('Land Accel.', '걷기 가속'), 0.05), pos('landTurn', t('Land Turning', '걷기 회전'), 0.05), pos('landSpace', t('Land Space', '걷기 간격')), pos('jumpSpeed', t('Jump Speed', '점프 속도'), 0.5), pos('stickForce', t('Stick Force', '붙는 힘'), 0.5), b.flight ? pos('landSmooth', t('Soft Landing', '착지 부드러움'), 0.5) : null, pos('height', t('Height', '키'))] : []),
        num(b, 'bank', t('Banking', '기울기'), { step: 0.1, min: 0, max: 10, def: 1 }), num(b, 'pitch', t('Pitch', '위아래 기울기'), { step: 0.1, min: 0, max: 10, def: 1 }),
      ], { closed: true }),
      panel(`boid-battle-${system}`, t('Battle', '전투'), [pos('health', t('Health', '체력')), pos('strength', t('Strength', '힘'), 0.05), pos('aggression', t('Aggression', '공격성')), num(b, 'accuracy', t('Accuracy', '정확도'), { step: 0.05, min: 0, max: 1 }), pos('range', t('Range', '사거리'))], { closed: true }),
      ...b.states.map((s, i) => boidState(s, i, system, b.states.length)),
      button(t('Add State', '상태 추가'), () => app.op('boid.state_add', { system }), { icon: 'add', className: 'block', testid: 'boid-state-add' }),
      panel(`boid-relations-${system}`, t('Relations', '관계'), [
        ...(p.relations ?? []).map((r, i) => {
          const owner = r.object ? app.doc.objects.find((o) => o.id === r.object) : activeObject(app.doc);
          return panel(`boid-relation-${system}-${i}`, owner?.name ?? t('(none)', '(없음)'), [
            row(t('Object', '오브젝트'), select({ value: r.object ?? '', options: [['', t('(this object)', '(이 오브젝트)')], ...app.doc.objects.filter((o) => o.id !== app.doc.activeId && o.particles?.length).map((o) => [o.id, o.name])], testid: `boid-relation-object-${i}`, onChange: (v) => { r.object = v || null; r.system = 1; app.changed('Relation', true); } })),
            row(t('System', '시스템'), select({ value: r.system ?? 1, options: (owner?.particles ?? []).map((s, k) => [k + 1, `${k + 1}. ${s.name}`]), testid: `boid-relation-system-${i}`, onChange: (v) => { r.system = Number(v); app.changed('Relation', true); } })),
            row(t('Relation', '관계'), select({ value: r.mode, options: named(BOID_RELATIONS), testid: `boid-relation-mode-${i}`, onChange: (v) => { r.mode = v; app.changed('Relation', true); } })),
          ], { actions: ui.targetButtons(system, i, p.relations.length, 'boid-relation') });
        }),
        button(t('Add Relation', '관계 추가'), () => app.op('boid.relation_add', { system }), { icon: 'add', className: 'block', testid: 'boid-relation-add' }),
      ], { closed: true }),
    ];
  };

  /** What stands for a particle, how large it is and which way it is turned. */
  const stand = (p, system, objectChoices) => {
    const pick = (key, def, options, label) => row(label, select({ value: p[key] ?? def, options, testid: `particle-${key}`, onChange: (v) => { p[key] = v || null; app.changed(label, true); } }));
    const flag = (key, label, def = false) => toggle({ value: p[key] ?? def, label, testid: `particle-${key}`, onChange: (v) => { p[key] = v; app.changed(label, true); } });
    const shown = p.renderAs ?? 'POINT';
    const instances = shown === 'OBJECT' || shown === 'COLLECTION';
    const part = { step: 0.05, min: 0, max: 1, def: 0 };
    return [
      panel(`ps-render-${system}`, t('Render', '렌더'), [
        pick('renderAs', 'POINT', [['POINT', t('Point', '점')], ['OBJECT', t('Object', '오브젝트')], ['COLLECTION', t('Collection', '컬렉션')], ['NONE', t('Nothing', '없음')]], t('Render As', '그리는 방식')),
        shown === 'OBJECT' ? pick('instanceObject', '', objectChoices(true).map(([id, name]) => [id ?? '', name]), t('Instance Object', '복제할 오브젝트')) : null,
        shown === 'COLLECTION' ? pick('instanceCollection', '', [['', t('(none)', '(없음)')], ...app.doc.collections.filter((c) => c.parent).map((c) => [c.id, c.name])], t('Collection', '컬렉션')) : null,
        shown === 'COLLECTION' ? flag('wholeCollection', t('Whole Collection', '컬렉션 전체')) : null,
        shown === 'COLLECTION' && !p.wholeCollection ? flag('pickRandom', t('Pick Random', '무작위로 고르기')) : null,
        instances && !p.wholeCollection ? flag('instanceRotation', t("Object's Rotation", '오브젝트 회전 쓰기')) : null,
        instances && !p.wholeCollection ? flag('instanceScale', t("Object's Scale", '오브젝트 크기 쓰기'), true) : null,
        num(p, 'size', t('Size', '크기'), { step: 0.01, min: 0.001 }), num(p, 'sizeRandom', t('Random Size', '크기 무작위'), part),
      ]),
      p.physics === 'BOIDS' ? null : panel(`ps-turn-${system}`, t('Rotation', '회전'), [
        toggle({ value: Boolean(p.rotations), label: t('Turn Particles', '파티클 회전'), testid: 'particle-rotations', onChange: (v) => { p.rotations = v; app.changed(t('Turn Particles', '파티클 회전'), true); } }),
        ...(p.rotations ? [
          pick('rotationAxis', 'VELOCITY', [['NONE', t('None', '없음')], ['NORMAL', t('Normal', '노멀')], ['NORMAL_TANGENT', t('Normal and Tangent', '노멀과 탄젠트')], ['VELOCITY', t('Velocity', '속도')], ...['X', 'Y', 'Z'].map((a) => [`GLOBAL_${a}`, t(`Global ${a}`, `글로벌 ${a}`)]), ...['X', 'Y', 'Z'].map((a) => [`OBJECT_${a}`, t(`Object ${a}`, `오브젝트 ${a}`)])], t('Looks Along', '향하는 축')),
          num(p, 'rotationRandom', t('Random', '무작위'), part), num(p, 'phase', t('Phase', '위상'), { step: 0.05, min: -1, max: 1, def: 0 }), num(p, 'phaseRandom', t('Random Phase', '위상 무작위'), { step: 0.05, min: 0, max: 2, def: 0 }),
          flag('spinDynamic', t('Turn While Flying', '날면서 회전')),
          ...(p.spinDynamic ? [pick('spin', 'NONE', [['NONE', t('None', '없음')], ['VELOCITY', t('Velocity', '속도')], ['HORIZONTAL', t('Horizontal', '수평')], ['VERTICAL', t('Vertical', '수직')], ...['X', 'Y', 'Z'].map((a) => [`GLOBAL_${a}`, t(`Global ${a}`, `글로벌 ${a}`)]), ['RANDOM', t('Random', '무작위')]], t('Spin Axis', '자전 축')), num(p, 'spinFactor', t('Spin (rad/s)', '자전 (rad/s)'), { step: 0.1, def: 1 })] : []),
        ] : []),
      ], { closed: !p.rotations }),
    ].filter(Boolean);
  };

  /** A hair system's part about shaping it by hand. */
  const hair = (p, system) => {
    const editing = app.doc.mode === 'PARTICLE_EDIT' && editedSystem(activeObject(app.doc)) === p;
    return [
      p.hair ? note(t(`Shaped by hand: ${p.hair.strands.length} strands`, `손으로 다듬음: ${p.hair.strands.length}가닥`)) : null,
      button(editing ? t('Leave Particle Edit', '파티클 편집 나가기') : t('Edit Hair', '헤어 편집'), () => app.op('particle.particle_edit_toggle', { system }), { icon: 'particles', className: `block${editing ? ' primary' : ''}`, testid: `hair-edit-${system}` }),
      p.hair ? row(t('Points per Hair', '가닥마다 점'), numField({ value: (p.hairSegments ?? 4) + 1, int: true, step: 1, min: 2, max: 100, testid: `hair-rekey-${system}`, onChange: (v, final) => { if (final && v !== (p.hairSegments ?? 4) + 1) app.op('particle.rekey', { system, keys: v }); } })) : null,
      p.hair ? button(t('Delete Edit', '편집 지우기'), () => app.op('particle.edited_clear', { system }), { icon: 'delete', className: 'block', testid: `hair-clear-${system}` }) : null,
    ];
  };

  /** A system that shows a liquid's particles: whose, which and how many. */
  const fluidParticles = (p) => {
    const domains = [['', t('(this object)', '(이 오브젝트)')], ...app.doc.objects.filter((o) => o.fluid && o.id !== app.doc.activeId).map((o) => [o.id, o.name])];
    fill(p, { fluidShare: 1 });
    return [row(t('Particles', '입자'), select({ value: p.fluidSource, options: named(FLUID_PARTICLES), testid: 'prop-fluidSource', onChange: (v) => { p.fluidSource = v; app.changed('Particles', true); } })), pick(p, 'fluidDomain', t('Domain', '도메인'), domains), num(p, 'fluidShare', t('Share', '비율'), { step: 0.05, min: 0, max: 1 })];
  };
  const particleExport = (p, system) => button(t('Export Sequence (.ply)...', '시퀀스 내보내기 (.ply)...'), () => app.op('particle.export_sequence', { system }), { icon: 'export', className: 'block', testid: `particle-export-${system}` });

  // ── fluids
  const guiding = (id, s) => panel(`${id}-guide`, t('Guides', '가이드'), [
    chk(s, 'guiding', t('Use Guides', '가이드 사용')),
    ...(s.guiding ? [
      (fill(s, { guideSource: 'EFFECTOR', guideAlpha: 2, guideBeta: 5, guideFactor: 2 }), row(t('Velocity From', '속도 출처'), select({ value: s.guideSource, options: named(['EFFECTOR', 'DOMAIN']), testid: 'prop-guideSource', onChange: (v) => { s.guideSource = v; app.changed('Guide Source', true); } }))),
      s.guideSource === 'DOMAIN' ? pick(s, 'guideParent', t('Domain', '도메인'), [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => (o.smoke || o.fluid) && o.id !== app.doc.activeId).map((o) => [o.id, o.name])]) : null,
      num(s, 'guideAlpha', t('Weight', '가중치'), { step: 0.5, min: 0 }), num(s, 'guideBeta', t('Size', '크기'), { int: true, step: 1, min: 0, max: 50 }), num(s, 'guideFactor', t('Velocity Factor', '속도 배율'), { step: 0.1 }),
      note(t('A higher weight follows the guide more slowly.', '가중치가 클수록 가이드를 천천히 따릅니다.')),
    ] : []),
  ], { closed: true });
  const smoke = (s) => {
    fill(s, { timeScale: 1, borders: 'CLOSED', dissolveSpeed: 25, dissolveLog: true, adaptiveMargin: 4, adaptiveThreshold: 0.02, adaptiveGrow: 0, noiseScale: 2, noiseStrength: 1, noisePosition: 1, noiseTime: 1 });
    return [
      panel('ph-smoke-more', t('Smoke Motion', '연기 움직임'), [num(s, 'timeScale', t('Time Scale', '시간 배율'), { step: 0.1, min: 0, max: 10 }), num(s, 'heat', t('Heat', '열'), { step: 0.1, def: 1 }), row(t('Borders', '경계'), select({ value: s.borders, options: named(['CLOSED', 'OPEN']), testid: 'prop-borders', onChange: (v) => { s.borders = v; app.changed('Borders', true); } })),
        chk(s, 'dissolve', t('Dissolve', '사라지기')), ...(s.dissolve ? [num(s, 'dissolveSpeed', t('Time', '시간'), { int: true, step: 1, min: 1, suffix: t(' fr', ' 프레임') }), chk(s, 'dissolveLog', t('Slow at the End', '끝에서 천천히'))] : [])]),
      panel('ph-smoke-adaptive', t('Adaptive Domain', '적응형 도메인'), [chk(s, 'adaptive', t('Follow the Smoke', '연기를 따라가기')), ...(s.adaptive ? [num(s, 'adaptiveMargin', t('Margin', '여백'), { int: true, step: 1, min: 2, max: 24, suffix: t(' cells', ' 칸') }), num(s, 'adaptiveThreshold', t('Threshold', '임계값'), { step: 0.005, min: 0.001, max: 1 }), num(s, 'adaptiveGrow', t('Beyond the Box', '상자 밖으로'), { int: true, step: 1, min: 0, max: 128, suffix: t(' cells', ' 칸') })] : [])], { closed: !s.adaptive }),
      panel('ph-smoke-noise', t('Noise', '노이즈'), [chk(s, 'noise', t('Finer Grid', '더 촘촘한 격자')), ...(s.noise ? [num(s, 'noiseScale', t('Upres Factor', '확대 배수'), { int: true, step: 1, min: 2, max: 6 }), num(s, 'noiseStrength', t('Strength', '세기'), { step: 0.1, min: 0 }), num(s, 'noisePosition', t('Scale', '크기'), { step: 0.1, min: 0.05 }), num(s, 'noiseTime', t('Time', '시간'), { step: 0.1 })] : [])], { closed: !s.noise }),
      guiding('ph-smoke', s), weights('ph-smoke', s),
    ];
  };
  const smokeFlow = (s) => {
    fill(s, { velocityFactor: 1, velocityNormal: 0, velocity: [0, 0, 0] });
    return [chk(s, 'useVelocity', t('Initial Velocity', '초기 속도')), ...(s.useVelocity ? [num(s, 'velocityFactor', t('Source', '움직임 배율'), { step: 0.1 }), num(s, 'velocityNormal', t('Normal', '노멀 방향'), { step: 0.1 })] : []), ...ui.vec(s, 'velocity', t('Push', '밀기'))];
  };
  const liquid = (s) => [chk(s, 'adaptive', t('Adaptive Domain', '적응형 도메인')), chk(s, 'speedVectors', t('Speed Vectors for Motion Blur', '모션 블러용 속도 벡터'))];
  const liquidMore = (s, obj) => {
    const baked = simBaked(obj);
    const add = (e) => openMenuBelow(e.currentTarget, named(FLUID_PARTICLES).map(([type, label]) => ({ label, testid: `fluid-add-${type}`, onClick: () => app.op('object.fluid_particles_add', { type }) })));
    return [
      guiding('ph-fluid', s), weights('ph-fluid', s, { optional: true }),
      panel('ph-fluid-export', t('Particles and Export', '입자와 내보내기'), [
        button(t('Add Particle System...', '파티클 시스템 추가...'), add, { icon: 'particles', className: 'block', testid: 'fluid-particles' }),
        button(t('Make Mesh from Particles', '입자로 메시 만들기'), () => app.op('object.particles_to_mesh', { system: -1 }), { icon: 'mesh', className: 'block', disabled: !baked, testid: 'fluid-to-mesh' }),
        button(t('Export Particles...', '입자 내보내기...'), () => app.op('fluid.export_particles'), { icon: 'export', className: 'block', disabled: !baked, testid: 'fluid-export-particles' }),
        button(t('Export Meshes...', '메시 내보내기...'), (e) => openMenuBelow(e.currentTarget, SEQUENCE_FORMATS.map((format) => ({ label: `.${format.toLowerCase()}`, testid: `fluid-export-${format}`, onClick: () => app.op('object.export_mesh_sequence', { format }) }))), { icon: 'export', className: 'block', disabled: !baked, testid: 'fluid-export-mesh' }),
        baked ? null : note(t('Bake it first.', '먼저 베이크하세요.')),
      ], { closed: true }),
    ];
  };
  const fluidGuide = (g) => panel('ph-fluid-guide-object', t('Fluid Guide', '유체 가이드'), [num(g, 'factor', t('Velocity Factor', '속도 배율'), { step: 0.1 }), row(t('Overlap', '겹칠 때'), select({ value: g.mode, options: named(GUIDE_MODES), testid: 'prop-guideMode', onChange: (v) => { g.mode = v; app.changed('Guide Mode', true); } })), note(t('Domains with Use Guides follow how this object moves.', '가이드를 켠 도메인이 이 오브젝트의 움직임을 따라갑니다.'))]);

  // ── dynamic paint
  const canvas = (s, index = 0) => {
    fill(s, { imageSize: 256, imageRange: 1, imageMaps: { paint: true, wet: true, displace: true, wave: true } });
    const map = (key, label) => toggle({ value: s.imageMaps[key] !== false, label, testid: `dpaint-map-${key}`, onChange: (v) => { s.imageMaps = { ...s.imageMaps, [key]: v }; app.changed('Maps', true); } });
    if (s.surface === 'WEIGHT') return [];
    return [panel('ph-paint-images', t('Image Sequence', '이미지 시퀀스'), [
      num(s, 'imageSize', t('Resolution', '해상도'), { int: true, step: 64, min: 16, max: 4096, suffix: ' px' }),
      ...(s.surface === 'WAVE' ? [map('wave', t('Wave Map', '파동 맵'))] : [map('paint', t('Paint Map', '페인트 맵')), map('wet', t('Wet Map', '젖음 맵')), s.displace ? map('displace', t('Displacement Map', '변위 맵')) : null]),
      s.surface === 'WAVE' || s.displace ? num(s, 'imageRange', t('Full White at', '흰색이 되는 높이'), { step: 0.05, min: 0.0001 }) : null,
      button(t('Save Image Sequence', '이미지 시퀀스 저장'), () => app.op('dpaint.output_images'), { icon: 'image', className: 'block', testid: 'dpaint-images' }),
      button(t('Bake and Save This Surface', '이 표면을 베이크해 저장'), () => app.op('dpaint.bake', { index, live: true }), { icon: 'physics', className: 'block', testid: 'dpaint-bake' }),
    ])];
  };
  const brush = (s, obj) => {
    const shown = s.source ?? 'BOX';
    const set = (key) => (v) => { s[key] = v; app.changed(key, true); };
    const particles = shown === 'PARTICLES';
    const near = particles ? (s.particleSmooth ?? 0) > 0 : shown !== 'VOLUME';
    const system = obj.particles?.[(s.system ?? 1) - 1];
    return [
      row(t('Paint Source', '칠하는 곳'), select({ value: shown, options: named(shown === 'BOX' ? ['BOX', ...PAINT_SOURCES] : PAINT_SOURCES), testid: 'prop-paintSource', onChange: set('source') })),
      ...(particles ? [
        row(t('System', '시스템'), select({ value: s.system ?? 1, options: (obj.particles ?? []).map((p, k) => [k + 1, `${k + 1}. ${p.name}`]), testid: 'prop-paintSystem', onChange: (v) => set('system')(Number(v)) })),
        system ? null : note(t('This object has no particle system.', '이 오브젝트에 파티클 시스템이 없습니다.')),
        chk(s, 'particleSize', t('Use Particle Size', '파티클 크기 사용')), s.particleSize ? null : num(s, 'particleRadius', t('Solid Radius', '꽉 찬 반지름'), { step: 0.01, min: 0.001, def: 0.2 }), num(s, 'particleSmooth', t('Smooth Radius', '번지는 반지름'), { step: 0.01, min: 0, def: 0.05 }),
      ] : shown === 'VOLUME' ? [] : [num(s, 'radius', t('Distance', '거리'), { step: 0.05, min: 0.001 })]),
      near ? row(t('Falloff', '감쇠'), select({ value: s.falloff ?? 'LINEAR', options: named(PAINT_FALLOFFS), testid: 'prop-paintFalloff', onChange: set('falloff') })) : null,
      ...(s.falloff === 'RAMP' ? ramp(s) : [row(t('Color', '색'), colorField({ value: s.color, testid: 'prop-color', onChange: (v, final) => { s.color = v; app.changed('Brush Color', final); } }))]),
      num(s, 'strength', t('Strength', '세기'), { step: 0.05, min: 0, max: 1 }), num(s, 'smudge', t('Smudge', '문지르기'), { step: 0.05, min: 0, max: 1, def: 0 }),
    ];
  };
  /** The stops of a brush's ramp, from the surface outwards. */
  const ramp = (s) => {
    s.ramp ??= [{ pos: 0, color: [...s.color], alpha: 1 }, { pos: 1, color: [...s.color], alpha: 0 }];
    const stop = (r, i) => panel(`dpaint-stop-${i}`, t(`Stop ${i + 1}`, `지점 ${i + 1}`), [
      num(r, 'pos', t('Position', '위치'), { step: 0.05, min: 0, max: 1, testid: `ramp-pos-${i}` }), row(t('Color', '색'), colorField({ value: r.color, testid: `ramp-color-${i}`, onChange: (v, final) => { r.color = v; app.changed('Ramp', final); } })), num(r, 'alpha', t('Alpha', '알파'), { step: 0.05, min: 0, max: 1, testid: `ramp-alpha-${i}` }),
    ], { actions: s.ramp.length > 1 ? small('close', t('Remove', '제거'), `ramp-remove-${i}`, () => { s.ramp.splice(i, 1); app.changed('Ramp', true); }) : null });
    return [...s.ramp.map(stop), button(t('Add Stop', '지점 추가'), () => { s.ramp.push({ pos: 0.5, color: [...s.color], alpha: 0.5 }); s.ramp.sort((a, b) => a.pos - b.pos); app.changed('Ramp', true); }, { icon: 'add', className: 'block', testid: 'ramp-add' })];
  };

  return { field, weights, boids, hair, stand, fluidParticles, particleExport, smoke, smokeFlow, liquid, liquidMore, fluidGuide, canvas, brush };
}

// ─────────────── the hair brush of the 3D view

/** The brush of this session, shared by every 3D view. */
export const hairBrush = defaultHairBrush();

/** The brush's settings as rows, for the view's side panel. `changed` redraws it. */
export function hairBrushPanel(app, changed) {
  const b = hairBrush;
  const n = (key, label, opts) => row(label, numField({ value: b[key], testid: `hair-${key}`, ...opts, onChange: (v) => { b[key] = v; app.invalidate(); } }));
  const c = (key, label) => toggle({ value: b[key], label, testid: `hair-${key}`, onChange: (v) => { b[key] = v; changed(); } });
  const obj = activeObject(app.doc);
  const systems = (obj?.particles ?? []).map((s, i) => [i, s]).filter(([, s]) => s.kind === 'HAIR');
  const shapes = ['SELECT', 'COMB', 'SMOOTH', 'PUFF', 'LENGTH', 'CUT', 'ADD', 'WEIGHT', 'DELETE'];
  return panel('hair-brush', t('Hair Brush', '헤어 브러시'), [
    systems.length > 1 ? row(t('System', '시스템'), select({ value: systems.find(([, s]) => s === editedSystem(obj))?.[0], options: systems.map(([i, s]) => [i, s.name]), testid: 'hair-system', onChange: (v) => { if (systems.find(([i]) => i === Number(v))?.[1] !== editedSystem(obj)) app.op('particle.particle_edit_toggle', { system: Number(v) }); } })) : null,
    row(t('Brush', '브러시'), select({ value: b.tool, options: shapes.map((id) => [id, id === 'SELECT' ? t('Select', '선택') : nameOf(HAIR_BRUSHES[id])]), testid: 'hair-tool', onChange: (v) => { b.tool = v; changed(); } })),
    b.tool === 'SELECT' ? null : n('radius', t('Radius', '반지름'), { int: true, step: 5, min: 2, max: 500, suffix: ' px' }),
    ['CUT', 'ADD', 'DELETE', 'SELECT'].includes(b.tool) ? null : n('strength', t('Strength', '세기'), { step: 0.05, min: 0, max: 1 }),
    ...(b.tool === 'ADD' ? [n('count', t('Count', '개수'), { int: true, step: 1, min: 1, max: 100 }), n('addLength', t('Length', '길이'), { step: 0.05, min: 0 }), h('div', { className: 'note-line' }, t('Length 0 takes that of the hair beside it.', '길이 0은 옆 헤어의 길이를 따릅니다.')), c('interpolate', t('Like Its Neighbours', '이웃을 닮게'))] : []),
    b.tool === 'WEIGHT' ? n('weight', t('Weight', '가중치'), { step: 0.05, min: 0, max: 1 }) : null,
    ['LENGTH', 'PUFF', 'WEIGHT'].includes(b.tool) ? c('invert', { LENGTH: t('Shrink', '줄이기'), PUFF: t('Lay Down', '눕히기'), WEIGHT: t('Take Away', '덜어내기') }[b.tool]) : null,
    b.tool === 'SELECT' ? null : c('mirrorX', t('Mirror X', 'X 대칭')),
    ['COMB', 'SMOOTH', 'PUFF', 'SELECT'].includes(b.tool) ? c('keepLengths', t('Keep Lengths', '길이 유지')) : null,
    ['COMB', 'SELECT'].includes(b.tool) ? c('keepRoots', t('Keep Roots', '뿌리 유지')) : null,
    ...(['COMB', 'SMOOTH', 'PUFF'].includes(b.tool) ? [c('deflect', t('Stay Out of the Skin', '표면 밖으로')), b.deflect ? n('deflectDistance', t('Distance', '거리'), { step: 0.005, min: 0 }) : null] : []),
    h('div', { className: 'btn-row' }, button(t('+X to -X', '+X → -X'), () => app.op('particle.mirror', { from: 'POSITIVE' }), { title: t('Copy the hair of the +X side to the other', '+X 쪽 헤어를 반대쪽에 복사'), testid: 'hair-mirror-pos' }), button(t('-X to +X', '-X → +X'), () => app.op('particle.mirror', { from: 'NEGATIVE' }), { title: t('Copy the hair of the -X side to the other', '-X 쪽 헤어를 반대쪽에 복사'), testid: 'hair-mirror-neg' })),
  ]);
}

/**
 * One touch of the hair brush in a view: a circle of `hairBrush.radius` pixels at (x, y). `view`: { project(p) → { x, y } (world point to
 * pixels), unproject(x, y, depthOf) → a world point as far away as `depthOf`, hit(x, y) → { point, normal } (world) or null, eye(p) → the
 * direction (world) from a point to the camera, xray }. `stroke` is kept for a whole stroke. Returns whether any hair changed.
 */
export function hairStroke(app, view, stroke, x, y, invert = false) {
  const doc = app.doc;
  const obj = activeObject(doc);
  const system = editedSystem(obj);
  if (!system) return false;
  makeEditable(doc, obj, system);
  stroke.matrix ??= worldMatrix(doc, obj).clone();
  stroke.inverse ??= stroke.matrix.clone().invert();
  if (!view.xray) stroke.tree ??= worldTree(doc, obj);
  const q = new Vector3();
  const world = (p) => { q.set(p[0], p[1], p[2]).applyMatrix4(stroke.matrix); return [q.x, q.y, q.z]; };
  const local = (p) => { q.set(p[0], p[1], p[2]).applyMatrix4(stroke.inverse); return [q.x, q.y, q.z]; };
  const b = hairBrush;
  const near = (p) => {
    const w = world(p);
    const s = view.project(w);
    const d = Math.hypot(s.x - x, s.y - y) / Math.max(1, b.radius);
    if (d >= 1 || !stroke.tree) return d;
    // Hair behind the skin is out of the brush's reach, unless the view sees through things.
    const eye = view.eye(w);
    const clear = 1e-3 * Math.max(1e-3, ...eye.map(Math.abs));
    return stroke.tree.ray(w.map((v, k) => v + eye[k] * clear * 5), eye) ? 2 : d;
  };
  const hit = b.tool === 'ADD' ? view.hit(x, y) : null;
  const depth = hit?.point ?? stroke.depth ?? view.hit(x, y)?.point ?? world([0, 0, 0]);
  stroke.depth = depth;
  const [from, to] = [view.unproject(stroke.x ?? x, stroke.y ?? y, depth), view.unproject(x, y, depth)];
  const [a, c] = [local(from), local(to)];
  const normal = hit && q.set(...hit.normal).transformDirection(stroke.inverse).toArray();
  const rim = local(view.unproject(x + b.radius, y, depth));
  const changed = hairDab(doc, obj, system, { ...b, invert: b.invert !== invert, near, delta: c.map((v, k) => v - a[k]), hit: hit && { point: local(hit.point), normal }, reach: Math.hypot(...rim.map((v, k) => v - c[k])) });
  stroke.x = x;
  stroke.y = y;
  if (changed) obj.cache?.particles?.delete?.(system);
  return changed > 0;
}

// ─────────────── sequences of files

const toBase64 = (bytes) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] ?? ''); r.onerror = () => reject(r.error); r.readAsDataURL(new Blob([bytes])); });

/**
 * Saves files [{ name, bytes }] that belong together. On the desktop the place of the first is asked for and the rest go beside it, numbered
 * after the name it was given; a browser gets one archive. Returns where, or null when it was cancelled.
 */
export async function saveSequence(files, archive) {
  if (!files.length) return null;
  const extension = files[0].name.split('.').pop();
  const filter = (e) => [{ name: e.toUpperCase(), extensions: [e] }];
  if (!isTauri) return files.length === 1 ? saveBlobFile(files[0].name, new Blob([files[0].bytes]), filter(extension)) : saveBlobFile(`${archive}.zip`, new Blob([zipFiles(files)], { type: 'application/zip' }), filter('zip'));
  const target = await saveBlobFile(files[0].name, new Blob([files[0].bytes]), filter(extension));
  if (!target || files.length === 1) return target;
  const cut = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1;
  const [folder, chosen] = [target.slice(0, cut), target.slice(cut).replace(/\.\w+$/, '').replace(/\d+$/, '')];
  const stem = (name) => name.replace(/\.\w+$/, '').replace(/\d+$/, '');
  const first = stem(files[0].name);
  let cancelled = false;
  const dialog = progressDialog(t('Saving the sequence', '시퀀스 저장 중'), () => { cancelled = true; });
  try {
    for (const [i, f] of files.entries()) {
      if (cancelled) return null;
      if (!i) continue;
      const name = stem(f.name) === first ? chosen + f.name.slice(first.length) : f.name;
      await invoke('write_base64_file', { path: folder + name, data: await toBase64(f.bytes), op: 'save' });
      dialog.set((i + 1) / files.length, name);
    }
  } finally { dialog.close(); }
  return target;
}

export function registerPhysicsFiles(app) {
  const active = () => activeObject(app.doc);
  const save = (make, archive, empty) => {
    let files;
    try { files = make(); } catch (error) { showError(t('Could not make the files', '파일을 만들 수 없습니다'), error?.message ?? error); return; }
    if (!files.length) { app.status(empty, true); return; }
    saveSequence(files, archive).then((target) => { if (target) { app.status(t(`Saved ${files.length} files: ${target}`, `파일 ${files.length}개 저장: ${target}`)); app.log(t(`Saved ${files.length} files`, `파일 ${files.length}개 저장`), 'report'); } })
      .catch((error) => showError(t('Could not save the files', '파일을 저장할 수 없습니다'), error?.message ?? error));
  };
  const format = { name: 'format', en: 'Format', ko: '형식', type: 'enum', def: 'PLY', options: SEQUENCE_FORMATS };
  const cloudFormat = { ...format, options: CLOUD_FORMATS };
  const system = { name: 'system', en: 'Particle System', ko: '파티클 시스템', type: 'int', def: 0, min: 0, step: 1 };
  register({ id: 'fluid.export_particles', en: 'Export Fluid Particles (.ply, .vdb)', ko: '유체 입자 내보내기 (.ply, .vdb)', icon: 'export', undo: false, poll: () => Boolean(active()?.fluid), props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'ALL', options: FLUID_PARTICLES }, cloudFormat],
    exec: (ctx, p) => save(() => cloudSequence(active(), { kind: p.type, format: p.format }), `${active().name}_particles`, t('Bake the liquid first', '먼저 액체를 베이크하세요')) });
  register({ id: 'object.export_mesh_sequence', en: 'Export Mesh Sequence', ko: '메시 시퀀스 내보내기', icon: 'export', undo: false, poll: () => active()?.type === 'MESH', props: [format],
    exec: (ctx, p) => save(() => (active().fluid && !simBaked(active()) ? [] : meshSequence(app.doc, active(), { format: p.format })), `${active().name}_mesh`, t('Bake the liquid first', '먼저 액체를 베이크하세요')) });
  register({ id: 'particle.export_sequence', en: 'Export Particle Sequence (.ply, .vdb)', ko: '파티클 시퀀스 내보내기 (.ply, .vdb)', icon: 'export', undo: false, poll: () => Boolean(active()?.particles?.length), props: [system, cloudFormat],
    exec: (ctx, p) => save(() => particleSequence(app.doc, active(), p.system, { format: p.format }), `${active().name}_particles`, t('There are no particles to export', '내보낼 파티클이 없습니다')) });
  register({ id: 'dpaint.output_images', en: 'Save Dynamic Paint Image Sequence', ko: '다이나믹 페인트 이미지 시퀀스 저장', icon: 'image', undo: false, poll: () => active()?.dynamicPaint?.role === 'CANVAS',
    exec: () => save(() => paintSequence(active()).map((f) => ({ name: f.name, bytes: f.image.grey16 ? encodeGreyPNG(f.image) : encodePNG(f.image) })), `${active().name}_paint`, t('Bake the canvas first; it needs UVs', '먼저 캔버스를 베이크하세요(UV가 필요합니다)')) });
}
