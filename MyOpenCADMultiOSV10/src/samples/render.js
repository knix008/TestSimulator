// Samples of the Render workbench: scenes with render materials, lights, a saved camera and a render project,
// ready to press Render.
import { presetProps } from '../wb/render-lib.js';
import { placementFromFrame } from '../core/placement.js';

const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });
const word = (language, ko, en) => (language === 'ko' ? ko : en);
const r3 = (v) => Math.round(v * 1e6) / 1e6;
/** A placement at `origin` whose local −Z (where lights shine) points at `target`. */
function aim(origin, target) {
  const d = origin.map((v, i) => v - target[i]); const l = Math.hypot(...d);
  const normal = d.map((v) => v / l);
  const p = placementFromFrame({ origin, xDir: [-normal[1], normal[0], 0], normal });
  return { base: p.base.map(r3), axis: p.axis.map(r3), angle: r3(p.angle) };
}

/** A render material of a preset for objects (its colour unless given). */
function material(doc, objects, preset, label, extra = {}) {
  return doc.addObject('render.material', { label, props: { Objects: objects, Preset: preset, AppliedPreset: preset, ...presetProps(preset, { withColor: true }), ...extra } }).name;
}

export const RENDER_SAMPLES = [
  {
    id: 'render-still-life', group: 'other', icon: 'renderMaterial', workbench: 'render', view: 'iso',
    ko: ['유리와 금속 정물', '나무 판 위의 유리 공·유리컵, 광택·헤어라인 금속, 도자기 고리: 하늘빛·면 조명·저장한 카메라'],
    en: ['Glass and metal still life', 'A glass ball and tumbler, polished and brushed metal and a ceramic ring on a wooden board: sky, soft box and a saved camera'],
    build(doc, { language = 'en' } = {}) {
      const w = (ko, en) => word(language, ko, en);
      const board = doc.addObject('part.box', { label: w('나무 판', 'Board'), props: { Length: 220, Width: 140, Height: 8, Placement: at(-110, -70, -8) } }).name;
      const ball = doc.addObject('part.sphere', { label: w('유리 공', 'Glass ball'), props: { Radius: 22, Placement: at(-48, 8, 22) } }).name;
      const glass = doc.addObject('part.tube', { label: w('유리컵', 'Tumbler'), props: { OuterRadius: 18, InnerRadius: 16, Height: 55, Placement: at(8, 34, 0) } }).name;
      const cone = doc.addObject('part.cone', { label: w('금속 원뿔', 'Metal cone'), props: { Radius1: 16, Radius2: 3, Height: 42, Placement: at(62, -18, 0) } }).name;
      const rod = doc.addObject('part.cylinder', { label: w('금속 기둥', 'Metal post'), props: { Radius: 11, Height: 72, Placement: at(66, 38, 0) } }).name;
      const ring = doc.addObject('part.torus', { label: w('도자기 고리', 'Ceramic ring'), props: { Radius1: 17, Radius2: 6, Placement: at(-8, -36, 6) } }).name;
      const colours = { [board]: '#a8743f', [ball]: '#cfe9ee', [glass]: '#cfe9ee', [cone]: '#d9dce0', [rod]: '#c3c7cc', [ring]: '#f1ede4' };
      for (const [n, c] of Object.entries(colours)) doc.setView(n, 'ShapeColor', c);
      const mats = [
        material(doc, [board], 'wood', w('나무', 'Wood')),
        material(doc, [ball, glass], 'glass', w('유리', 'Glass')),
        material(doc, [cone], 'polishedMetal', w('광택 금속', 'Polished metal')),
        material(doc, [rod], 'brushedMetal', w('헤어라인 금속', 'Brushed metal')),
        material(doc, [ring], 'ceramic', w('도자기', 'Ceramic')),
      ];
      const area = doc.addObject('render.areaLight', { label: w('소프트박스', 'Soft box'), props: { Width: 160, Height: 120, Power: 220, Placement: aim([-120, -140, 230], [0, 0, 20]) } }).name;
      const lamp = doc.addObject('render.pointLight', { label: w('전구', 'Bulb'), props: { Power: 300, Radius: 8, Color: '#ffd9a8', Placement: at(160, 60, 140) } }).name;
      const cam = doc.addObject('render.camera', { label: w('정면 카메라', 'Front camera'), props: { Position: [190, -250, 150], Target: [5, 0, 22], Up: [0, 0, 1], FieldOfView: 30, FocusDistance: 0, FNumber: 0 } }).name;
      doc.addObject('render.project', {
        label: w('정물 렌더', 'Still life render'),
        props: { CameraSource: 'camera', Camera: cam, Width: 800, Height: 500, Samples: 96, Background: 'sky', Time: '16:30', Ground: 'shadow', Group: [...mats, area, lamp, cam] },
      });
    },
  },
  {
    id: 'render-studio', group: 'other', icon: 'renderAreaLight', workbench: 'render', view: 'iso',
    ko: ['스튜디오 제품 사진', '유광 도장 상자·고무 바퀴·헤어라인 축·빛나는 공: 그러데이션 배경, 바닥, 스폿·면 조명, 피사계 심도'],
    en: ['Studio product shot', 'A glossy painted box, a rubber wheel, a brushed axle and a glowing ball: gradient background, floor, spot and area lights, depth of field'],
    build(doc, { language = 'en' } = {}) {
      const w = (ko, en) => word(language, ko, en);
      const box = doc.addObject('part.box', { props: { Length: 70, Width: 50, Height: 40, Placement: at(-35, -25, 0) } }).name;
      const body = doc.addObject('part.fillet', { label: w('도장 상자', 'Painted box'), props: { Base: { obj: box, subs: [] }, Radius: 6, AllEdges: true } }).name;
      doc.setView(box, 'Visibility', false);
      const wheel = doc.addObject('part.torus', { label: w('고무 바퀴', 'Rubber wheel'), props: { Radius1: 20, Radius2: 8, Placement: at(70, 0, 28, [1, 0, 0], 90) } }).name;
      const axle = doc.addObject('part.cylinder', { label: w('축', 'Axle'), props: { Radius: 5, Height: 60, Placement: at(40, 0, 28, [0, 1, 0], 90) } }).name;
      const glow = doc.addObject('part.sphere', { label: w('빛나는 공', 'Glowing ball'), props: { Radius: 9, Placement: at(-20, 45, 9) } }).name;
      for (const [n, c] of [[body, '#c8282e'], [wheel, '#2a2b2e'], [axle, '#c9ccd1'], [glow, '#ffe2a8']]) doc.setView(n, 'ShapeColor', c);
      const mats = [
        material(doc, [body], 'glossyPaint', w('빨간 도장', 'Red paint'), { Color: '#c8282e' }),
        material(doc, [wheel], 'rubber', w('고무', 'Rubber')),
        material(doc, [axle], 'brushedMetal', w('헤어라인 금속', 'Brushed metal')),
        material(doc, [glow], 'custom', w('발광', 'Glow'), { Color: '#ffe2a8', Roughness: 40, EmissionColor: '#ffc46b', EmissionStrength: 8 }),
      ];
      const key = doc.addObject('render.areaLight', { label: w('주 조명', 'Key light'), props: { Width: 140, Height: 90, Power: 140, Placement: aim([-90, -110, 170], [10, 0, 20]) } }).name;
      const rim = doc.addObject('render.spotLight', { label: w('윤곽 조명', 'Rim light'), props: { Power: 450, ConeAngle: 28, Softness: 50, Color: '#cfe0ff', Placement: aim([120, 120, 140], [10, 0, 20]) } }).name;
      const cam = doc.addObject('render.camera', { label: w('제품 카메라', 'Product camera'), props: { Position: [170, -190, 120], Target: [15, 5, 18], Up: [0, 0, 1], FieldOfView: 30, FocusDistance: 0, FNumber: 5.6 } }).name;
      doc.addObject('render.project', {
        label: w('제품 렌더', 'Product render'),
        props: { CameraSource: 'camera', Camera: cam, Width: 800, Height: 600, Samples: 96, Background: 'gradient', GradientTop: '#f6f7f9', GradientBottom: '#9aa3ad', EnvironmentStrength: 0.8, Ground: 'floor', GroundColor: '#d7d9dc', GroundReflection: 8, Group: [...mats, key, rim, cam] },
      });
    },
  },
];
