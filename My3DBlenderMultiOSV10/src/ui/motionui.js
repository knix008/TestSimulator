// The settings of motion blur: the scene's shutter, and what an object says of its own blur.
import { objectMotion } from '../core/motion.js';
import { register } from '../core/ops.js';
import { choice } from '../core/opprops.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { stripCurves } from './stripcurves.js';
import { button, noteLine } from './widgets.js';

/** Ways a shutter opens and closes, as curves over the time it is open. */
export const SHUTTER_CURVES = {
  MAX: { en: 'Open at Once', ko: '한 번에 열기', curve: '0,1 0.5,1 1,1' },
  SHARP: { en: 'Sharp', ko: '날카롭게', curve: '0,0 0.125,0.04 0.375,0.5 0.5,1 0.625,0.5 0.875,0.04 1,0' },
  SMOOTH: { en: 'Smooth', ko: '매끄럽게', curve: '0,0 0.125,0.06 0.375,0.94 0.5,1 0.625,0.94 0.875,0.06 1,0' },
  ROOT: { en: 'Root', ko: '제곱근', curve: '0,0 0.125,0.44 0.375,0.95 0.5,1 0.625,0.95 0.875,0.44 1,0' },
  ROUND: { en: 'Round', ko: '둥글게', curve: '0,0 0.07,0.5 0.25,0.9 0.5,1 0.75,0.9 0.93,0.5 1,0' },
  LINE: { en: 'Line', ko: '직선', curve: '0,0v 0.5,1v 1,0v' },
};
export function registerMotionOps() {
  register({ id: 'render.shutter_curve_preset', en: 'Shutter Curve Preset', ko: '셔터 커브 프리셋', icon: 'curve', props: [choice('shape', 'Shape', '모양', 'SMOOTH', Object.keys(SHUTTER_CURVES))], exec: ({ doc }, { shape }) => {
    if (!SHUTTER_CURVES[shape]) return false;
    doc.render.motionBlur = { enabled: false, shutter: 0.5, position: 'CENTER', ...doc.render.motionBlur, curve: SHUTTER_CURVES[shape].curve };
    return true;
  } });
}

/** The scene's shutter. `kit`: the makers of rows of the properties editor. */
export function shutterPanel(app, { panel, chk, num, sel, pick }) {
  const r = app.doc.render;
  const s = (r.motionBlur ??= { enabled: false, shutter: 0.5, position: 'CENTER' });
  const realtime = r.engine === 'REALTIME';
  return panel('r-motion', t('Motion Blur', '모션 블러'), [
    chk(s, 'enabled', t('Motion Blur', '모션 블러')),
    ...(s.enabled ? [
      num(s, 'shutter', t('Shutter', '셔터'), { min: 0.01, max: 16, step: 0.05 }),
      sel(s, 'position', [['START', t('Start on Frame', '프레임에서 시작')], ['CENTER', t('Center on Frame', '프레임이 가운데')], ['END', t('End on Frame', '프레임에서 끝')]], t('Position', '위치')),
      realtime ? num(s, 'steps', t('Steps', '단계'), { int: true, min: 1, max: 128, step: 1, def: 8, testid: 'motion-steps' }) : null,
      realtime ? null : pick(s, 'rolling', 'NONE', [['NONE', t('None', '없음')], ['TOP', t('Top to Bottom', '위에서 아래로')]], t('Rolling Shutter', '롤링 셔터')),
      !realtime && s.rolling === 'TOP' ? num(s, 'rollingDuration', t('Row Exposure', '한 줄 노출'), { min: 0, max: 1, step: 0.05, def: 0.1 }) : null,
      h('div', { className: 'note-line' }, t('Shutter Curve', '셔터 커브')),
      stripCurves(s, 'SHUTTER', 'shutter', (final) => app.changed(t('Shutter Curve', '셔터 커브'), final)),
      h('div', { className: 'btn-row even' }, ...Object.entries(SHUTTER_CURVES).map(([shape, c]) => button(t(c.en, c.ko), () => app.op('render.shutter_curve_preset', { shape }), { testid: `shutter-${shape}` }))),
      noteLine(realtime
        ? t('The picture is drawn at each step of the open shutter and averaged: more steps, smoother trails.', '셔터가 열린 동안을 단계마다 그려 평균합니다. 단계가 많을수록 자국이 매끄럽습니다.')
        : t('Objects, meshes that change shape, the camera and volumes that know their speed are blurred; lights stand still. Each object has a panel of its own for its steps. The Vector pass is left empty.', '오브젝트, 모양이 바뀌는 메시, 카메라, 속도를 아는 볼륨이 흐려지고 라이트는 멈춰 있습니다. 단계 수는 오브젝트마다 따로 정합니다. 벡터 패스는 비워 둡니다.')),
    ] : []),
  ], { icon: 'render' });
}

/** What an object (or the camera) says of its own blur; used by the path tracer. */
export function objectMotionPanel(app, obj, { panel, chk, num }) {
  const held = objectMotion(obj);
  // Written into the object only once something is changed.
  const s = new Proxy(held, { set: (o, key, value) => { o[key] = value; obj.motionBlur = { ...o }; return true; } });
  return panel('ob-motion', t('Motion Blur', '모션 블러'), [
    chk(s, 'use', t('Motion Blur', '모션 블러')),
    held.use && obj.type !== 'CAMERA' && obj.type !== 'EMPTY' ? chk(s, 'deform', t('Deformation', '변형')) : null,
    held.use ? num(s, 'steps', t('Steps', '단계'), { int: true, min: 1, max: 7, step: 1, testid: 'object-motion-steps' }) : null,
    app.doc.render.motionBlur?.enabled ? null : noteLine(t('Motion blur is off in the render settings.', '렌더 설정에서 모션 블러가 꺼져 있습니다.')),
  ], { closed: true });
}
