// The side panels of the animation editors: a curve with its keys and modifiers, a driver, a strip with its track, an action with its slots.
import { FCURVE_MODIFIERS, FMODIFIER_COMMON, HANDLE_TYPES, INTERPOLATIONS, KEY_TYPES, autoHandles, curveEnds, evalCurve, setInterp, settleEnds } from '../core/anim.js';
import { activeCurve, curveLabel, curveMeta, targetOf, tidyMeta } from '../core/animchannels.js';
import { actionById, actionUsers, bagRange, playRange, slotBag } from '../core/animlink.js';
import { moveKeys } from '../core/animops.js';
import { anySelected, settleKeys } from '../core/curvetools.js';
import { activeObject } from '../core/doc.js';
import { actionTarget } from '../core/markers.js';
import { STRIP_BLENDS, STRIP_HOLDS, stripActionRange, stripTime, syncActionLength, syncStripEnd } from '../core/nla.js';
import { activeStrip } from '../core/nlaops.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { propName, t } from './i18n.js';
import { button, colorField, numField, panel, row, select, textField, toggle } from './widgets.js';

const note = (text, testid) => h('div', { className: 'note-line', dataset: testid ? { testid } : undefined }, text);
const KEY_EASINGS = ['AUTO', 'IN', 'OUT', 'IN_OUT'];
const round = (x) => Math.round(x * 100) / 100;

export function animPanel(app, kind, api) {
  const body = h('div', { className: 'anim-side', dataset: { testid: `${kind}-side` } });
  let shown = '';
  const { changed } = api;
  /** A change while a drag goes on shows at once; the end of it is one step to undo. */
  const soon = (label, final) => { if (final) changed(label); else { app.setFrame(app.doc.frame); api.redraw(); } };

  /** The control points of an envelope: a frame, and how far down and up the curve reaches there. */
  const points = (m, i, label) => {
    const list = (m.points ??= []);
    const num = (p, k, name) => numField({ value: p[name] ?? 0, step: name === 'f' ? 1 : 0.1, testid: `fmod-${i}-point-${k}-${name}`, onChange: (v, final) => { p[name] = v; if (final) list.sort((a, b) => a.f - b.f); soon(label, final); } });
    const add = () => {
      const f = app.doc.frame;
      if (list.some((p) => p.f === f)) return;
      list.push({ f, min: m.min ?? -1, max: m.max ?? 1 });
      list.sort((a, b) => a.f - b.f);
      changed(label);
    };
    return h('div', { className: 'fmod-points' }, note(t('Control points: frame, min, max', '제어점: 프레임, 최소, 최대')),
      ...list.map((p, k) => h('div', { className: 'fmod-point' }, num(p, k, 'f'), num(p, k, 'min'), num(p, k, 'max'), h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `fmod-${i}-point-remove-${k}` }, onClick: () => { list.splice(k, 1); changed(label); } }, icon('close', 11)))),
      button(t('Add Point', '제어점 추가'), add, { icon: 'add', className: 'block', testid: `fmod-${i}-point-add` }));
  };
  /** F-modifiers of a curve or a strip, with everything they can be told. */
  const modifierForms = (mods, label) => mods.map((m, i) => {
    const id = (name) => `fmod-${i}-${name}`;
    const spec = FCURVE_MODIFIERS[m.type];
    const set = (name, v, final = true) => { m[name] = v; soon(label, final); };
    const field = (name, def) => {
      if (def.when && !def.when(m)) return '';
      const value = m[name] ?? def.def;
      if (def.points) return points(m, i, label);
      if (def.options) return row(name === 'fn' ? t('Function', '함수') : propName(name), select({ value, options: def.options, testid: id(name), onChange: (v) => set(name, v) }));
      if (typeof def.def === 'boolean') return toggle({ value: Boolean(value), label: propName(name), testid: id(name), onChange: (v) => set(name, v) });
      if (Array.isArray(def.def)) return row(propName(name), textField({ value: value.join(' '), testid: id(name), onChange: (v) => set(name, v.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite)) }));
      if (name === 'additive') return toggle({ value: Boolean(value), label: propName(name), testid: id(name), onChange: (v) => set(name, v ? 1 : 0) });
      return row(propName(name), numField({ value, step: def.step ?? 0.1, min: def.min, max: def.max, testid: id(name), onChange: (v, final) => set(name, v, final) }));
    };
    const small = (name, title, testid, act, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick: act }, icon(name, 12));
    const swap = (to) => () => { [mods[i], mods[to]] = [mods[to], mods[i]]; changed(label); };
    return h('div', { className: `fmod${m.mute ? ' muted' : ''}`, dataset: { testid: `fmod-${i}` } },
      h('div', { className: 'fmod-head' },
        small(m.folded ? 'right' : 'down', t('Fold', '접기'), `fmod-fold-${i}`, () => { m.folded = !m.folded; app.commitSelection(); }),
        h('strong', null, m.name || t(spec.en, spec.ko)),
        h('span', { className: 'fmod-tools' },
          small(m.mute ? 'eye-off' : 'eye', t('Use this modifier', '이 모디파이어 쓰기'), `fmod-mute-${i}`, () => set('mute', !m.mute)),
          small('up', t('Move up', '위로'), `fmod-up-${i}`, swap(i - 1), i === 0),
          small('down', t('Move down', '아래로'), `fmod-down-${i}`, swap(i + 1), i === mods.length - 1),
          small('close', t('Remove', '제거'), `fmod-remove-${i}`, () => { mods.splice(i, 1); changed(label); }))),
      ...(m.folded ? [] : [
        row(t('Name', '이름'), textField({ value: m.name ?? '', testid: id('name'), onChange: (v) => { if (v.trim()) m.name = v.trim(); else delete m.name; changed(label); } })),
        ...Object.entries(spec.props).map(([name, def]) => field(name, def)),
        toggle({ value: Boolean(m.useRange), label: t('Restrict Frame Range', '프레임 범위 제한'), testid: id('useRange'), onChange: (v) => set('useRange', v) }),
        ...(m.useRange ? ['rangeStart', 'rangeEnd', 'blendIn', 'blendOut'].map((name) => field(name, { ...FMODIFIER_COMMON[name], step: 1 })) : []),
        toggle({ value: Boolean(m.useInfluence), label: t('Use Influence', '영향 쓰기'), testid: id('useInfluence'), onChange: (v) => set('useInfluence', v) }),
        m.useInfluence ? field('influence', FMODIFIER_COMMON.influence) : '',
      ]));
  });
  const addModifier = (go) => row(t('Add', '추가'), select({ value: '', options: [['', t('Add Modifier...', '모디파이어 추가...')], ...Object.entries(FCURVE_MODIFIERS).map(([type, m]) => [type, t(m.en, m.ko)])], testid: 'fmod-add', onChange: (v) => { if (v) go(v); } }));
  const pair = (...buttons) => h('div', { className: 'btn-pair' }, buttons);
  const clipRow = (area) => pair(
    button(t('Copy', '복사'), () => { app.op(`${area}.fmodifier_copy`); shown = ''; }, { icon: 'copy', testid: 'fmod-copy', disabled: !app.canRun(`${area}.fmodifier_copy`) }),
    button(t('Paste', '붙여넣기'), () => app.op(`${area}.fmodifier_paste`, { only_active: true }), { icon: 'paste', testid: 'fmod-paste', disabled: !app.canRun(`${area}.fmodifier_paste`) }));

  // ── A curve
  const keyRows = (c, k) => {
    const label = t('Key', '키');
    const { keys } = c;
    const interp = k.interp ?? 'BEZIER';
    const move = (df, dv, final) => {
      const others = keys.filter((x) => x !== k).map((x) => [x, x.sel, x.selL, x.selR]);
      for (const [x] of others) { delete x.sel; delete x.selL; delete x.selR; }
      const was = [k.sel, k.selL, k.selR];
      k.sel = true;
      moveKeys(keys, (f, v) => [f + df, v + dv]);
      for (const [x, ...s] of [...others, [k, ...was]]) ['sel', 'selL', 'selR'].forEach((n, j) => { if (s[j] === undefined) delete x[n]; else x[n] = s[j]; });
      keys.sort((a, b) => a.f - b.f);
      soon(label, final);
    };
    const typeOf = (side) => k[`type${side}`] ?? k.handleType ?? 'AUTO';
    const setType = (side, v) => {
      const types = { L: typeOf('L'), R: typeOf('R'), [side]: v };
      if (types.L === types.R) { k.handleType = types.L; delete k.typeL; delete k.typeR; } else { k.typeL = types.L; k.typeR = types.R; }
    };
    const put = (side, name, n, v) => {
      k[name] = n ? [k[name][0], v] : [side === 'L' ? Math.min(k.f, v) : Math.max(k.f, v), k[name][1]];
      const was = typeOf(side);
      if (was === 'VECTOR') setType(side, 'FREE'); else if (was !== 'FREE') setType(side, 'ALIGNED');
      settleKeys(keys);
    };
    const handle = (side, name) => (k[name] && interp === 'BEZIER' ? [
      row(side === 'L' ? t('Left Handle', '왼쪽 핸들') : t('Right Handle', '오른쪽 핸들'), select({ value: typeOf(side), options: HANDLE_TYPES, testid: `key-type${side}`, onChange: (v) => { setType(side, v); autoHandles(keys); changed(label); } })),
      ...[0, 1].map((n) => row(n ? t('Value', '값') : t('Frame', '프레임'), numField({ value: k[name][n], step: n ? 0.1 : 1, testid: `key-${name}-${n}`, onChange: (v, final) => { put(side, name, n, v); soon(label, final); } }))),
    ] : []);
    const number = (name, text, def, opts = {}) => row(text, numField({ value: k[name] ?? def, step: 0.1, testid: `key-${name}`, ...opts, onChange: (v, final) => { k[name] = v; soon(label, final); } }));
    return [
      row(t('Interpolation', '보간'), select({ value: interp, options: INTERPOLATIONS, testid: 'curve-interp', onChange: (v) => { setInterp(k, v); autoHandles(keys); changed(label); } })),
      ['CONSTANT', 'LINEAR', 'BEZIER'].includes(interp) ? '' : row(t('Easing', '가감속'), select({ value: k.easing ?? 'AUTO', options: KEY_EASINGS, testid: 'key-easing', onChange: (v) => { k.easing = v; changed(label); } })),
      interp === 'BACK' ? number('back', t('Back', '되돌아가는 정도'), 1.70158) : '',
      interp === 'ELASTIC' ? number('amplitude', t('Amplitude', '진폭'), 0, { min: 0 }) : '',
      interp === 'ELASTIC' ? number('period', t('Period', '주기'), 0) : '',
      row(t('Key Frame', '키 프레임'), numField({ value: k.f, step: 1, testid: 'key-f', onChange: (v, final) => move(v - k.f, 0, final) })),
      row(t('Value', '값'), numField({ value: k.v, step: 0.1, testid: 'key-v', onChange: (v, final) => move(0, v - k.v, final) })),
      row(t('Key Type', '키 종류'), select({ value: k.type ?? 'KEYFRAME', options: KEY_TYPES, testid: 'key-type', onChange: (v) => { if (v === 'KEYFRAME') delete k.type; else k.type = v; changed(label); } })),
      ...handle('L', 'hl'), ...handle('R', 'hr'),
    ];
  };
  const curvePanel = () => {
    const c = activeCurve(app.doc, true);
    if (!c) return [note(t('Click a channel on the left', '왼쪽 채널을 누르세요'))];
    const { anim } = c.target;
    const color = anim.meta?.[c.path]?.color;
    const key = c.keys.find(anySelected);
    const COLOR = t('Curve Color', '커브 색');
    return [
      panel('graph-curve', t('F-Curve', 'F-커브'), [
        note(curveLabel(c.path), 'curve-name'),
        row(t('Extrapolation', '외삽'), select({ value: anim.extrapolation?.[c.path] ?? 'CONSTANT', options: ['CONSTANT', 'LINEAR'], testid: 'curve-extrapolation', onChange: (v) => { (anim.extrapolation ??= {})[c.path] = v; autoHandles(c.keys); changed(t('Extrapolation', '외삽')); } })),
        row(t('Smoothing', '매끄럽게'), select({ value: anim.meta?.[c.path]?.smooth ? 'CONT_ACCEL' : 'NONE', options: [['NONE', t('None', '없음')], ['CONT_ACCEL', t('Continuous Acceleration', '가속도를 이어서')]], testid: 'curve-smoothing', onChange: (v) => { if (v === 'NONE') { delete anim.meta?.[c.path]?.smooth; tidyMeta(anim, c.path); } else curveMeta(anim, c.path).smooth = true; autoHandles(c.keys, curveEnds(anim, c.path)); settleEnds(anim); changed(t('Smoothing', '매끄럽게')); } })),
        toggle({ value: Boolean(color), label: t('Own Color', '색 직접 정하기'), testid: 'curve-own-color', onChange: (v) => { if (v) curveMeta(anim, c.path).color = [1, 0.6, 0.2]; else { delete anim.meta[c.path].color; tidyMeta(anim, c.path); } changed(COLOR); } }),
        color ? row(t('Color', '색'), colorField({ value: color, testid: 'curve-color', onChange: (v, final) => { curveMeta(anim, c.path).color = v; soon(COLOR, final); } })) : '',
      ], { icon: 'ed-graph' }),
      panel('graph-key', t('Active Key', '활성 키'), key ? keyRows(c, key) : [note(c.samples ? t('This curve holds samples, not keys.', '이 커브에는 키 대신 샘플이 들어 있습니다.') : t('Select a key', '키를 선택하세요'))], { icon: 'keyframe' }),
      panel('graph-modifiers', t('Modifiers', '모디파이어'), [...modifierForms(anim.modifiers?.[c.path] ?? [], t('F-Curve Modifier', 'F-커브 모디파이어')), addModifier((type) => app.op('graph.fmodifier_add', { type, ref: c.ref, path: c.path })), clipRow('graph')], { icon: 'modifier' }),
    ];
  };

  // ── A driver
  const activeDriver = () => { const a = app.doc.animActive; return a?.driver != null ? { home: targetOf(app.doc, a.ref), index: a.driver, driver: targetOf(app.doc, a.ref)?.drivers?.[a.driver] } : {}; };
  const driverPanel = () => {
    const { doc } = app;
    const { home, index, driver: d } = activeDriver();
    const addDriver = button(t('Add Driver', '드라이버 추가'), () => app.op('object.driver_add'), { icon: 'add', className: 'block', testid: 'driver-add' });
    if (!d) return [note(t('Click a driver', '드라이버를 누르세요')), activeObject(doc) ? addDriver : ''];
    const done = () => changed(t('Driver', '드라이버'));
    const objects = [['', t('(none)', '(없음)')], ...doc.objects.map((o) => [o.id, o.name])];
    return [
      row(t('Property', '속성'), textField({ value: d.path, testid: 'driver-path', onChange: (v) => { d.path = v; done(); } })),
      row(t('Type', '종류'), select({ value: d.type ?? 'SCRIPTED', options: ['SCRIPTED', 'AVERAGE', 'SUM', 'MIN', 'MAX'], testid: 'driver-type', onChange: (v) => { d.type = v; done(); } })),
      (d.type ?? 'SCRIPTED') === 'SCRIPTED' ? row(t('Expression', '식'), textField({ value: d.expression, testid: 'driver-expression', onChange: (v) => { d.expression = v; done(); } })) : '',
      d._error ? h('div', { className: 'driver-error', dataset: { testid: 'driver-error' } }, t('This expression cannot be used: only numbers, variables and maths functions.', '이 식은 쓸 수 없습니다: 숫자, 변수, 수학 함수만 됩니다.')) : '',
      note(t('Variables', '변수')),
      ...(d.variables ?? []).map((v, i) => h('div', { className: 'driver-var', dataset: { testid: `driver-var-${i}` } },
        row(t('Name', '이름'), textField({ value: v.name, testid: `driver-var-name-${i}`, onChange: (x) => { v.name = x; done(); } })),
        row(t('Object', '오브젝트'), select({ value: v.object ?? '', options: objects, testid: `driver-var-object-${i}`, onChange: (x) => { v.object = x || null; done(); } })),
        row(t('Path', '경로'), textField({ value: v.path, testid: `driver-var-path-${i}`, onChange: (x) => { v.path = x; done(); } })),
        button(t('Remove', '제거'), () => { d.variables.splice(i, 1); done(); }, { icon: 'remove', className: 'block' }))),
      button(t('Add Variable', '변수 추가'), () => { (d.variables ??= []).push({ name: `var${d.variables.length + 1}`, object: null, path: 'location.0' }); done(); }, { icon: 'add', className: 'block', testid: 'driver-var-add' }),
      pair(button(t('Copy', '복사'), () => { app.op('graph.driver_variables_copy'); shown = ''; }, { icon: 'copy', title: t('Copy the variables', '변수 복사'), testid: 'driver-vars-copy' }), button(t('Paste', '붙여넣기'), () => app.op('graph.driver_variables_paste'), { icon: 'paste', title: t('Paste variables', '변수 붙여넣기'), testid: 'driver-vars-paste', disabled: !app.canRun('graph.driver_variables_paste') })),
      button(t('Delete Driver', '드라이버 삭제'), () => { home.drivers.splice(index, 1); doc.animActive = null; done(); }, { icon: 'delete', className: 'block', testid: 'driver-delete' }),
      addDriver,
    ];
  };

  // ── A strip
  const stripPanel = () => {
    const found = activeStrip(app.doc);
    if (!found) return [note(t('Click a strip', '스트립을 누르세요')), ...blendingPanel()];
    const { target, anim, strip } = found;
    const track = anim.nlaTracks?.find((x) => x.id === strip.track);
    const place = () => Math.max(0, anim.nla.indexOf(strip));
    const field = (name, label, { def = 0, step = 1, min, max, after = null } = {}) => row(label, numField({ value: strip[name] ?? def, step, min, max, testid: `nla-${name}`, onChange: (v, final) => { strip[name] = v; after?.(v); soon(label, final); } }));
    const check = (name, label, after = null) => toggle({ value: Boolean(strip[name]), label, testid: `nla-${name}`, onChange: (v) => { strip[name] = v; after?.(v); changed(label); } });
    const sync = () => syncStripEnd(strip);
    const transition = strip.type === 'TRANSITION';
    const sound = strip.type === 'SOUND';
    const clip = !strip.type || strip.type === 'CLIP';
    /** A value of the strip with keys of its own, over the scene's frames. */
    const ownCurve = (name, label, now, opts) => {
      const keys = strip.curves?.[name] ?? [];
      const f = app.doc.frame;
      const here = keys.find((k) => k.f === f);
      const put = (v, final) => {
        const list = ((strip.curves ??= {})[name] ??= []);
        const k = list.find((x) => x.f === f);
        if (k) k.v = v; else { list.push({ f, v, interp: 'BEZIER' }); list.sort((a, b) => a.f - b.f); }
        autoHandles(list);
        soon(label, final);
      };
      return [row(label, numField({ value: keys.length ? evalCurve(keys, f) : now, ...opts, testid: `nla-curve-${name}`, onChange: put })),
        note(keys.length ? `${t('Keys at', '키')}: ${keys.map((k) => k.f).join(', ')}` : t('Change the value to put a key on this frame', '값을 바꾸면 이 프레임에 키가 생깁니다')),
        button(t('Remove Key Here', '이 프레임의 키 제거'), () => { strip.curves[name] = keys.filter((k) => k !== here); changed(label); }, { icon: 'delete', className: 'block', disabled: !here, testid: `nla-curve-remove-${name}` })];
    };
    const from = (v) => { if (transition) strip.start = Math.min(v, strip.end - 1); else { strip.end += v - strip.start; strip.start = v; } };
    return [
      panel('nla-strip', t('Active Strip', '활성 스트립'), [
        row(t('Name', '이름'), textField({ value: strip.name, testid: 'nla-name', onChange: (v) => { if (v.trim()) strip.name = v.trim(); changed(t('Name', '이름')); } })),
        row(t('Start', '시작'), numField({ value: strip.start, step: 1, testid: 'nla-start', onChange: (v, final) => { from(v); soon(t('Start', '시작'), final); } })),
        transition || sound ? row(t('End', '끝'), numField({ value: strip.end, step: 1, testid: 'nla-end', onChange: (v, final) => { strip.end = Math.max(strip.start + 1, v); soon(t('End', '끝'), final); } })) : note(`${t('End', '끝')}: ${round(strip.end)}`, 'nla-end'),
        ...(transition || sound ? [] : [
          row(t('Extrapolation', '외삽'), select({ value: strip.extrapolate ?? 'NOTHING', options: STRIP_HOLDS, testid: 'nla-extrapolate', onChange: (v) => { strip.extrapolate = v; changed(t('Extrapolation', '외삽')); } })),
          row(t('Blending', '블렌딩'), select({ value: strip.blend ?? 'REPLACE', options: STRIP_BLENDS, testid: 'nla-blend', onChange: (v) => { strip.blend = v; changed(t('Blending', '블렌딩')); } })),
          check('autoBlend', t('Auto Blend In/Out', '자동 블렌드')),
          strip.autoBlend ? '' : field('blendIn', t('Blend In', '블렌드 인'), { min: 0 }),
          strip.autoBlend ? '' : field('blendOut', t('Blend Out', '블렌드 아웃'), { min: 0 }),
          clip ? check('reverse', t('Reversed', '거꾸로')) : '',
          check('useInfluenceCurve', t('Animated Influence', '영향에 키 주기')),
          ...(strip.useInfluenceCurve ? ownCurve('influence', t('Influence', '영향'), strip.influence ?? 1, { step: 0.05, min: 0, max: 1 }) : [field('influence', t('Influence', '영향'), { def: 1, step: 0.05, min: 0, max: 1 })]),
        ]),
        ...(clip ? [check('useTimeCurve', t('Animated Strip Time', '스트립 시간에 키 주기')), ...(strip.useTimeCurve ? [...ownCurve('stripTime', t('Strip Time', '스트립 시간'), stripTime({ ...strip, useTimeCurve: false }, app.doc.frame), { step: 1 }), check('cyclicTime', t('Cyclic Strip Time', '스트립 시간 되풀이'))] : [])] : []),
        check('mute', t('Muted', '음소거')),
      ], { icon: 'ed-nla' }),
      ...(clip ? [panel('nla-clip', t('Action Clip', '액션 클립'), [
        note(`${t('Action', '액션')}: ${actionById(app.doc, strip.source)?.name ?? strip.name} (${stripActionRange(strip).map(round).join(' – ')})`),
        row(t('Action Start', '액션 시작'), numField({ value: strip.actionStart ?? stripActionRange(strip)[0], step: 1, testid: 'nla-actionStart', onChange: (v, final) => { strip.actionStart = v; sync(); soon(t('Action Start', '액션 시작'), final); } })),
        row(t('Action End', '액션 끝'), numField({ value: strip.actionEnd ?? stripActionRange(strip)[1], step: 1, testid: 'nla-actionEnd', onChange: (v, final) => { strip.actionEnd = v; sync(); soon(t('Action End', '액션 끝'), final); } })),
        check('syncLength', t('Sync Length', '액션 길이에 맞추기'), (v) => { if (v) syncActionLength(strip); }),
        field('scale', t('Scale', '크기'), { def: 1, step: 0.1, min: 0.0001, after: sync }),
        field('repeat', t('Repeat', '반복'), { def: 1, step: 1, min: 0.1, after: sync }),
        button(t('Sync Length Now', '지금 길이 맞추기'), () => app.op('nla.action_sync_length', { active: true }), { icon: 'sync', className: 'block', testid: 'nla-sync' }),
      ], { icon: 'ed-dopesheet' })] : []),
      ...(track ? [panel('nla-track', t('Active Track', '활성 트랙'), [row(t('Name', '이름'), textField({ value: track.name, testid: 'nla-track-name', onChange: (v) => { if (v.trim()) track.name = v.trim(); changed(t('Name', '이름')); } }))], { icon: 'data' })] : []),
      ...(transition || sound ? [] : [panel('nla-modifiers', t('Modifiers', '모디파이어'), [...modifierForms(strip.modifiers ?? [], t('Strip Modifier', '스트립 모디파이어')), addModifier((type) => app.op('nla.fmodifier_add', { type, only_active: true })), clipRow('nla')], { icon: 'modifier' })]),
      panel('nla-tools', t('Tools', '도구'), [
        button(t('Add Transition to Next', '다음으로 전환 추가'), () => app.op('nla.transition_add', { index: place() }), { icon: 'seq-fade', className: 'block', testid: 'nla-transition', disabled: target !== activeObject(app.doc) }),
        button(t('Split at Current Frame', '현재 프레임에서 나누기'), () => app.op('nla.split', { index: place() }), { icon: 'cut', className: 'block', testid: 'nla-split', disabled: target !== activeObject(app.doc) }),
        button(t('Delete Strip', '스트립 삭제'), () => { app.op('nla.click_select', { ref: app.doc.nlaActive?.ref, strip: strip.id }); app.op('nla.delete'); }, { icon: 'delete', className: 'block', testid: 'nla-delete' }),
      ], { icon: 'tool' }),
      ...blendingPanel(),
    ];
  };

  // ── The action being edited
  const blendingPanel = () => {
    const anim = actionTarget(app.doc)?.anim;
    if (!anim || !Object.keys(anim.fcurves ?? {}).length) return [];
    const set = (name, v, final = true) => { anim[name] = v; soon(t('Action Blending', '액션 블렌딩'), final); };
    return [panel(`${kind}-blending`, t('Action over the Tracks', '트랙 위의 액션'), [
      row(t('Blending', '블렌딩'), select({ value: anim.actionBlend ?? 'REPLACE', options: STRIP_BLENDS, testid: 'action-blend', onChange: (v) => set('actionBlend', v) })),
      row(t('Extrapolation', '외삽'), select({ value: anim.actionExtrapolation ?? 'HOLD', options: STRIP_HOLDS, testid: 'action-extrapolation', onChange: (v) => set('actionExtrapolation', v) })),
      row(t('Influence', '영향'), numField({ value: anim.actionInfluence ?? 1, step: 0.05, min: 0, max: 1, testid: 'action-influence', onChange: (v, final) => set('actionInfluence', v, final) })),
    ], { icon: 'ed-nla', closed: true })];
  };
  const actionPanel = () => {
    const { doc } = app;
    const target = actionTarget(doc);
    const anim = target?.anim;
    const action = actionById(doc, anim?.action);
    const list = doc.actions ?? [];
    const out = [];
    const pick = row(t('Action', '액션'), select({ value: action ? String(list.indexOf(action)) : '', options: [['', t('(its own curves)', '(자기 커브)')], ...list.map((a, i) => [String(i), a.name])], testid: 'action-pick', onChange: (v) => { if (v === '') app.op('action.unlink'); else app.op('action.assign', { index: Number(v), linked: true }); } }));
    if (!action) {
      out.push(panel('dopesheet-action', t('Action', '액션'), target ? [pick,
        note(t('These curves belong to this one thing only. Save them as an action to use them again or on others.', '이 커브는 이 대상 하나만의 것입니다. 다시 쓰거나 다른 대상에도 쓰려면 액션으로 저장하세요.')),
        button(t('Save as Action', '액션으로 저장'), () => app.op('action.new', { name: target.name ?? 'Action' }), { icon: 'save', className: 'block', disabled: !app.canRun('action.new'), testid: 'action-panel-save' })] : [note(t('Select an object', '오브젝트를 선택하세요'))], { icon: 'ed-dopesheet' }));
    } else {
      const slot = action.slots?.find((s) => s.handle === anim.slot) ?? null;
      const index = list.indexOf(action);
      const [a, b] = playRange(action, anim.slot);
      const range = (name, label, now) => row(label, numField({ value: action[name] ?? now, step: 1, testid: `action-${name}`, onChange: (v, final) => { action[name] = v; soon(label, final); } }));
      out.push(panel('dopesheet-action', t('Action', '액션'), [
        pick,
        row(t('Name', '이름'), textField({ value: action.name, testid: 'action-name', onChange: (v) => app.op('action.rename', { index, name: v }) })),
        note(`${t('Used by', '쓰는 곳')}: ${actionUsers(doc, action.id).length}`),
        toggle({ value: Boolean(action.useFrameRange), label: t('Manual Frame Range', '프레임 범위 직접 정하기'), testid: 'action-useFrameRange', onChange: (v) => { action.useFrameRange = v; if (v && action.frameStart == null) [action.frameStart, action.frameEnd] = bagRange(slotBag(action, anim.slot)); changed(t('Frame Range', '프레임 범위')); } }),
        ...(action.useFrameRange ? [range('frameStart', t('Start', '시작'), a), range('frameEnd', t('End', '끝'), b)] : [note(`${t('Frames', '프레임')}: ${round(a)} – ${round(b)}`)]),
      ], { icon: 'ed-dopesheet' }));
      out.push(panel('dopesheet-slots', t('Slots', '슬롯'), [
        ...(action.slots ? [row(t('Slot', '슬롯'), select({ value: slot ? String(slot.handle) : '', options: [['', t('(none)', '(없음)')], ...action.slots.map((s) => [String(s.handle), s.name])], testid: 'action-slot', onChange: (v) => { if (v === '') app.op('anim.slot_unassign_from_id'); else app.op('action.slot_assign', { slot: Number(v) }); } })),
          slot ? row(t('Name', '이름'), textField({ value: slot.name, testid: 'slot-name', onChange: (v) => app.op('action.rename', { index, slot: slot.handle, name: v }) })) : ''] : [note(t('This action has no slots yet.', '이 액션에는 아직 슬롯이 없습니다.'))]),
        ...((action.slots?.length ?? 0) > 0 ? [note(t('Selected for moving to a new action', '새 액션으로 옮길 슬롯')), ...action.slots.map((s) => toggle({ value: Boolean(s.sel), label: s.name, testid: `slot-sel-${s.handle}`, onChange: (v) => { if (v) s.sel = true; else delete s.sel; app.commitSelection(); } })),
          button(t('Move to New Action', '새 액션으로 옮기기'), () => app.op('anim.slot_channels_move_to_new_action'), { icon: 'new', className: 'block', disabled: !app.canRun('anim.slot_channels_move_to_new_action'), testid: 'slot-move' })] : []),
        button(t('New Slot', '새 슬롯'), () => app.op('anim.slot_new_for_id'), { icon: 'add', className: 'block', disabled: !app.canRun('anim.slot_new_for_id'), testid: 'slot-new' }),
        action.slots ? '' : button(t('Give It a Slot', '슬롯 있는 액션으로 바꾸기'), () => app.op('anim.convert_legacy_action'), { icon: 'sync', className: 'block', disabled: !app.canRun('anim.convert_legacy_action'), testid: 'slot-convert' }),
      ], { icon: 'data' }));
    }
    const c = activeCurve(doc, false);
    const key = c?.keys.find((k) => k.sel);
    if (key) out.push(panel('dopesheet-key', t('Active Key', '활성 키'), [note(`${c.obj?.name ?? ''} · ${curveLabel(c.path)}`), ...keyRows(c, key)], { icon: 'keyframe' }));
    return [...out, ...blendingPanel()];
  };

  const build = () => (kind === 'nla' ? stripPanel() : api.drivers() ? driverPanel() : kind === 'graph' ? curvePanel() : actionPanel());
  /** What the panel says now: it is built anew only when this changes. */
  const mark = () => {
    const { doc } = app;
    const base = [api.state.mode, doc.animActive, doc.nlaActive, app.language?.(), doc.activeId];
    if (api.drivers()) { const { driver } = activeDriver(); return JSON.stringify([base, driver, driver?._error, doc.objects.map((o) => o.name)]); }
    const a = actionTarget(doc)?.anim;
    base.push(Boolean(a && Object.keys(a.fcurves ?? {}).length), a?.actionBlend, a?.actionInfluence, a?.actionExtrapolation);
    if (kind === 'nla') { const s = activeStrip(doc); return JSON.stringify([base, s?.strip, s?.anim.nlaTracks, s?.strip.useInfluenceCurve || s?.strip.useTimeCurve ? doc.frame : 0]); }
    const c = activeCurve(doc, kind === 'graph');
    const anim = c?.target.anim;
    return JSON.stringify([base, c?.ref, c?.path, c?.keys.find(anySelected), anim?.modifiers?.[c.path], anim?.extrapolation?.[c.path], anim?.meta?.[c.path], Boolean(c?.samples), ...(kind === 'dopesheet' ? [a?.action, a?.slot, (doc.actions ?? []).map((x) => [x.id, x.name, x.useFrameRange, x.frameStart, x.frameEnd, x.slots?.map((s) => [s.handle, s.name, s.sel])])] : [])]);
  };
  return {
    body,
    reset() { shown = ''; },
    sync() {
      if (api.state[`${kind}-panelCollapsed`] || app.widgetActive(body)) return;
      const now = mark();
      if (now === shown) return;
      shown = now;
      const { scrollTop } = body;
      body.replaceChildren(...build().filter(Boolean));
      body.scrollTop = scrollTop;
    },
  };
}
