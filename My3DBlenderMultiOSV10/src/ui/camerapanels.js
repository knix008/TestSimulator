// A camera's settings: its lens, panoramas, the film, what is sharp, how it is shown, and the pictures behind it.
import { BACKGROUND_DEFAULTS, LENS_DEFAULTS } from '../core/lens.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { lensRows } from './lensscript.js';
import { presetRow, safeRows } from './presetui.js';
import { button, panel } from './widgets.js';

/** `fields`: the Properties editor's makers of rows. */
export function cameraPanels(app, d, { num, chk, pick, vec }) {
  const L = LENS_DEFAULTS;
  const mm = { step: 1, min: 0.1, suffix: ' mm' };
  const deg = { step: 1, suffix: '°' };
  const n = (key, label, opts) => num(d, key, label, { def: L[key], ...opts });
  const kind = d.kind ?? 'PERSP';
  const type = d.panorama ?? 'EQUIRECTANGULAR';
  const longitudes = () => [n('longitudeMin', t('Longitude From', '경도 시작'), deg), n('longitudeMax', t('Longitude To', '경도 끝'), deg)];
  const panorama = {
    EQUIRECTANGULAR: () => [n('latitudeMin', t('Latitude From', '위도 시작'), { ...deg, min: -90, max: 90 }), n('latitudeMax', t('Latitude To', '위도 끝'), { ...deg, min: -90, max: 90 }), ...longitudes()],
    FISHEYE_EQUIDISTANT: () => [n('fisheyeFov', t('Field of View', '시야각'), { ...deg, min: 0.1, max: 3600 })],
    FISHEYE_EQUISOLID: () => [n('fisheyeLens', t('Lens', '렌즈'), { ...mm, step: 0.5, min: 0.01 }), n('fisheyeFov', t('Field of View', '시야각'), { ...deg, min: 0.1, max: 3600 })],
    FISHEYE_LENS_POLYNOMIAL: () => {
      d.polynomial ??= [...L.polynomial];
      return [n('fisheyeFov', t('Field of View', '시야각'), { ...deg, min: 0.1, max: 3600 }), ...[0, 1, 2, 3, 4].map((i) => num(d.polynomial, i, `K${i}`, { step: 0.001, testid: `prop-k${i}` }))];
    },
    CENTRAL_CYLINDRICAL: () => [n('cylinderMin', t('Height From', '높이 시작'), { step: 0.1 }), n('cylinderMax', t('Height To', '높이 끝'), { step: 0.1 }), ...longitudes(), n('cylinderRadius', t('Cylinder Radius', '원통 반지름'), { step: 0.1, min: 0.0001 })],
  };
  const lens = panel('d-camera', t('Lens', '렌즈'), [
    pick(d, 'kind', 'PERSP', [['PERSP', t('Perspective', '원근')], ['ORTHO', t('Orthographic', '직교')], ['PANO', t('Panoramic', '파노라마')], ['CUSTOM', t('Custom (Script)', '사용자 지정 (스크립트)')]], t('Type', '종류')),
    ...(kind === 'CUSTOM' ? lensRows(app, d) : []),
    kind === 'PERSP' || kind === 'CUSTOM' ? num(d, 'lens', t('Focal Length', '초점 거리'), mm) : null,
    kind === 'ORTHO' ? num(d, 'orthoScale', t('Orthographic Scale', '직교 배율'), { step: 0.1, min: 0.001 }) : null,
    ...(kind === 'PANO' ? [
      pick(d, 'panorama', 'EQUIRECTANGULAR', [
        ['EQUIRECTANGULAR', t('Equirectangular', '등장방형')], ['EQUIANGULAR_CUBEMAP_FACE', t('Cube Map Face', '큐브맵 한 면')], ['MIRRORBALL', t('Mirror Ball', '거울 공')],
        ['FISHEYE_EQUIDISTANT', t('Fisheye Equidistant', '어안 등거리')], ['FISHEYE_EQUISOLID', t('Fisheye Equisolid', '어안 등입체각')], ['FISHEYE_LENS_POLYNOMIAL', t('Fisheye Polynomial', '어안 다항식')],
        ['CENTRAL_CYLINDRICAL', t('Cylindrical', '원통')],
      ], t('Panorama', '파노라마')),
      ...(panorama[type]?.() ?? []),
      h('div', { className: 'note-line' }, t('Path-traced pictures show the panorama. The other views look through a plain lens.', '패스 트레이싱 렌더에서 파노라마로 보입니다. 다른 보기는 일반 렌즈로 보여 줍니다.')),
    ] : []),
    n('shiftX', t('Shift X', '시프트 X'), { step: 0.01 }), n('shiftY', t('Shift Y', '시프트 Y'), { step: 0.01 }),
    num(d, 'clipStart', t('Clip Start', '클립 시작'), { step: 0.01, min: 0.0001 }), num(d, 'clipEnd', t('Clip End', '클립 끝'), { step: 10, min: 0.01 }),
    button(t('Set as Active Camera', '활성 카메라로 설정'), () => app.op('object.camera_set_active'), { className: 'block' }),
  ], { icon: 'camera' });
  const film = panel('d-sensor', t('Sensor', '센서'), [
    presetRow(app, 'camera'),
    pick(d, 'fit', 'HORIZONTAL', [['AUTO', t('Automatic', '자동')], ['HORIZONTAL', t('Width', '폭')], ['VERTICAL', t('Height', '높이')]], t('Fit', '맞춤')),
    d.fit === 'VERTICAL' ? n('sensorHeight', t('Sensor Height', '센서 높이'), mm) : num(d, 'sensor', d.fit === 'AUTO' ? t('Sensor Size', '센서 크기') : t('Sensor Width', '센서 폭'), mm),
  ], { closed: true });
  const sharp = panel('d-dof', t('Depth of Field', '피사계 심도'), [
    chk(d, 'dofEnabled', t('Enabled', '켜기')),
    pick(d, 'dofObject', null, [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o.data !== d).map((o) => [o.id, o.name])], t('Focus on Object', '초점 오브젝트')),
    d.dofObject ? null : num(d, 'dofFocus', t('Focus Distance', '초점 거리'), { step: 0.1, min: 0 }), num(d, 'fstop', t('F-Stop', '조리개'), { step: 0.1, min: 0.1 }),
    n('blades', t('Blades', '조리개 날'), { int: true, step: 1, min: 0, max: 16 }), n('bladeTurn', t('Rotation', '회전'), deg), n('apertureRatio', t('Ratio', '비율'), { step: 0.1, min: 0.01, max: 10 }),
  ], { closed: true });
  const guide = (key, label) => chk({ get [key]() { return Boolean(d.guides?.includes(key)); }, set [key](on) { d.guides = on ? [...(d.guides ?? []), key] : d.guides.filter((g) => g !== key); } }, key, label);
  d.passepartout ??= true;
  const shown = panel('d-cam-display', t('Viewport Display', '뷰포트 표시'), [
    chk(d, 'passepartout', t('Dim Outside the Frame', '틀 밖을 어둡게')), num(d, 'passepartoutAlpha', t('Darkness', '어둡기'), { step: 0.05, min: 0, max: 1, def: 0.5 }),
    h('div', { className: 'note-line' }, t('Guides', '안내선')),
    guide('THIRDS', t('Thirds', '3등분')), guide('CENTER', t('Center', '가운데')), guide('DIAGONAL', t('Diagonals', '대각선')), guide('GOLDEN', t('Golden Ratio', '황금비')),
    chk(d, 'safeAreas', t('Safe Areas', '안전 영역')), ...safeRows(app, d),
  ], { closed: true });
  const images = app.doc.images.map((i) => [i.id, i.name]);
  const clips = app.doc.clips.filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name]);
  const list = d.backgrounds ?? [];
  if (list.length) d.showBackgrounds ??= true;
  for (const b of list) { b.show ??= true; b.offset ??= [0, 0]; }
  const D = BACKGROUND_DEFAULTS;
  const none = [null, t('(none)', '(없음)')];
  const one = (b, i) => [
    h('div', { className: 'note-line', dataset: { testid: `background-${i}` } }, t(`Background ${i + 1}`, `배경 ${i + 1}`)),
    chk(b, 'show', t('Show', '표시')),
    pick(b, 'source', D.source, [['IMAGE', t('Picture', '이미지')], ['CLIP', t('Movie Clip', '무비 클립')]], t('Source', '소스')),
    b.source === 'CLIP' ? pick(b, 'clip', null, [none, ...clips], t('Clip', '클립')) : pick(b, 'image', null, [none, ...images], t('Picture', '이미지')),
    b.source === 'CLIP' ? chk(b, 'undistorted', t('Without Lens Distortion', '렌즈 왜곡 없이')) : null,
    num(b, 'alpha', t('Opacity', '불투명도'), { step: 0.05, min: 0, max: 1, def: D.alpha }),
    pick(b, 'depth', D.depth, [['BACK', t('Behind', '뒤')], ['FRONT', t('In Front', '앞')]], t('Depth', '깊이')),
    pick(b, 'method', D.method, [['FIT', t('Fit', '맞춤')], ['CROP', t('Crop', '자르기')], ['STRETCH', t('Stretch', '늘이기')]], t('Frame Method', '채우는 방식')),
    ...vec(b, 'offset', t('Offset', '오프셋'), { step: 0.01 }),
    num(b, 'rotation', t('Rotation', '회전'), { ...deg, def: 0 }), num(b, 'scale', t('Scale', '배율'), { step: 0.05, min: 0.01, def: 1 }),
    chk(b, 'flipX', t('Flip Horizontally', '좌우 뒤집기')), chk(b, 'flipY', t('Flip Vertically', '상하 뒤집기')),
    button(t('Remove Background', '배경 제거'), () => app.op('view3d.background_image_remove', { index: i }), { icon: 'delete', className: 'block', testid: `background-remove-${i}` }),
  ];
  const behind = panel('d-backgrounds', t('Background Images', '배경 이미지'), [
    list.length ? chk(d, 'showBackgrounds', t('Show Backgrounds', '배경 표시')) : null,
    ...list.flatMap(one),
    button(t('Open Picture...', '이미지 열기...'), () => app.op('view3d.background_image_open'), { icon: 'open', className: 'block', testid: 'background-open' }),
    button(t('Add Background', '배경 추가'), () => app.op('view3d.background_image_add', clips.length && !images.length ? { source: 'CLIP' } : {}), { icon: 'add', className: 'block', testid: 'background-add' }),
  ], { closed: !list.length });
  return [lens, film, sharp, shown, behind];
}
