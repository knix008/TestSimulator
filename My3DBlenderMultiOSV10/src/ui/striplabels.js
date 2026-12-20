// What strips, their settings and their choices are called.
import { enumName, t } from './i18n.js';

/** Types of strips: English, Korean, the icon, and the colour on the timeline. */
export const STRIP_KINDS = {
  COLOR: ['Color', '색', 'color', '#8a8f3c'], TEXT: ['Text', '텍스트', 'text', '#5a8fa8'], IMAGE: ['Image', '이미지', 'image', '#8c5aa8'], MOVIE: ['Movie', '동영상', 'video', '#4f6aa8'], SOUND: ['Sound', '소리', 'sound', '#3f9e93'],
  SCENE: ['Scene', '장면', 'scene', '#4f8a55'], CLIP: ['Movie Clip', '무비 클립', 'ed-clip', '#5d63a6'], MASK: ['Mask', '마스크', 'mask', '#8a4f5a'], META: ['Meta', '메타', 'join', '#7d6a4f'],
  ADJUSTMENT: ['Adjustment Layer', '조정 레이어', 'mod-balance', '#6a7a8a'], MULTICAM: ['Multicam Selector', '멀티캠', 'camera', '#4f7d78'],
  CROSS: ['Crossfade', '크로스페이드', 'seq-fade', '#a86a4f'], GAMMA_CROSS: ['Gamma Crossfade', '감마 크로스', 'seq-fade', '#b5743f'], WIPE: ['Wipe', '와이프', 'mod-mirror', '#a84f6a'],
  ADD: ['Add', '더하기', 'add', '#94663f'], SUBTRACT: ['Subtract', '빼기', 'remove', '#94663f'], MULTIPLY: ['Multiply', '곱하기', 'close', '#94663f'], ALPHA_OVER: ['Alpha Over', '알파 오버', 'up', '#94663f'], ALPHA_UNDER: ['Alpha Under', '알파 언더', 'down', '#94663f'], OVER_DROP: ['Over Drop', '그림자 얹기', 'object', '#94663f'], COLORMIX: ['Color Mix', '색 혼합', 'palette', '#94663f'],
  GLOW: ['Glow', '글로우', 'sun', '#a8894f'], TRANSFORM: ['Transform', '변환', 'tool-transform', '#a8894f'], SPEED: ['Speed Control', '속도 조절', 'seq-speed', '#a8894f'], GAUSSIAN_BLUR: ['Gaussian Blur', '가우시안 블러', 'mod-smooth', '#a8894f'],
};
export const kindName = (type) => { const k = STRIP_KINDS[type]; return k ? t(k[0], k[1]) : enumName(type); };
export const kindIcon = (type) => STRIP_KINDS[type]?.[2] ?? 'ed-sequencer';
export const TAG_COLORS = { COLOR_01: '#e2605b', COLOR_02: '#f1a355', COLOR_03: '#f1dc55', COLOR_04: '#7bcc7b', COLOR_05: '#5db6ea', COLOR_06: '#8d59da', COLOR_07: '#c673b8', COLOR_08: '#7a5441', COLOR_09: '#5f5f5f' };

const NAMES = {
  blend: { REPLACE: ['Replace', '대체'], CROSS: ['Cross', '크로스'], DARKEN: ['Darken', '어둡게'], MULTIPLY: ['Multiply', '곱하기'], BURN: ['Color Burn', '색 번'], LINEAR_BURN: ['Linear Burn', '선형 번'], LIGHTEN: ['Lighten', '밝게'], SCREEN: ['Screen', '스크린'], DODGE: ['Color Dodge', '색 닷지'], ADD: ['Add', '더하기'], OVERLAY: ['Overlay', '오버레이'], SOFT_LIGHT: ['Soft Light', '소프트 라이트'], HARD_LIGHT: ['Hard Light', '하드 라이트'], VIVID_LIGHT: ['Vivid Light', '비비드 라이트'], LINEAR_LIGHT: ['Linear Light', '선형 라이트'], PIN_LIGHT: ['Pin Light', '핀 라이트'], DIFFERENCE: ['Difference', '차이'], EXCLUSION: ['Exclusion', '제외'], SUBTRACT: ['Subtract', '빼기'], HUE: ['Hue', '색조'], SATURATION: ['Saturation', '채도'], COLOR: ['Color', '색'], VALUE: ['Value', '명도'], ALPHA: ['Alpha Over', '알파 오버'], ALPHA_UNDER: ['Alpha Under', '알파 언더'], GAMMA_CROSS: ['Gamma Cross', '감마 크로스'], SUB: ['Subtract', '빼기'], MUL: ['Multiply', '곱하기'] },
  graphs: { SIMPLE: ['One', '하나'], DOUBLE: ['Two', '둘'], TRIPLE: ['Three', '셋'] },
  fit: { FIT: ['Scale to Fit', '화면 안에 맞춤'], FILL: ['Scale to Fill', '화면 채움'], STRETCH: ['Stretch to Fill', '늘여서 채움'], ORIGINAL: ['Use Original Size', '원래 크기'] },
  filter: { AUTO: ['Auto', '자동'], NEAREST: ['Nearest', '가장 가까운 점'], BILINEAR: ['Bilinear', '쌍선형'], CUBIC_MITCHELL: ['Cubic Mitchell', '3차 (미첼)'], CUBIC_BSPLINE: ['Cubic B-Spline', '3차 (B-스플라인)'], BOX: ['Box', '평균'], NONE: ['None', '없음'], BICUBIC: ['Bicubic', '쌍삼차'] },
  wipe: { SINGLE: ['Single', '한쪽'], DOUBLE: ['Double', '양쪽'], IRIS: ['Iris', '원'], CLOCK: ['Clock', '시계'] },
  direction: { OUT: ['Out', '밖으로'], IN: ['In', '안으로'] },
  speed: { STRETCH: ['Stretch', '늘여 맞춤'], MULTIPLY: ['Multiply', '배속'], FRAME_NUMBER: ['Frame Number', '프레임 번호'], LENGTH: ['Length', '길이 (%)'] },
  unit: { PERCENT: ['Percent', '퍼센트'], PIXELS: ['Pixels', '픽셀'] },
  space: { sRGB: ['sRGB', 'sRGB'], 'Non-Color': ['Non-Color', '색 아님'] },
  alpha: { STRAIGHT: ['Straight', '스트레이트'], PREMUL: ['Premultiplied', '알파가 곱해짐'] },
  side: { LEFT: ['Left', '왼쪽'], CENTER: ['Center', '가운데'], RIGHT: ['Right', '오른쪽'], TOP: ['Top', '위'], BOTTOM: ['Bottom', '아래'] },
  input: { CAMERA: ['Camera', '카메라'], SEQUENCER: ['Sequencer', '시퀀서'] },
  method: { LIFT_GAMMA_GAIN: ['Lift/Gamma/Gain', '리프트/감마/게인'], OFFSET_POWER_SLOPE: ['Offset/Power/Slope', '오프셋/파워/슬로프'] },
  tonemapType: { RH_SIMPLE: ['Rh Simple', 'Rh 단순'], RD_PHOTORECEPTOR: ['R/D Photoreceptor', 'R/D 광수용체'] },
  mask: { STRIP: ['Strip', '스트립'], ID: ['Mask', '마스크'] }, maskTime: { RELATIVE: ['Relative', '스트립 기준'], ABSOLUTE: ['Absolute', '장면 기준'] },
  timecode: { NONE: ['None', '없음'], RECORD_RUN: ['Record Run', '기록 시간'], RECORD_RUN_NO_GAPS: ['Record Run No Gaps', '빈틈 없이 (그림 순서)'] },
  storage: { PROJECT: ['Project', '프로젝트'], PER_STRIP: ['Per Strip', '스트립마다'] },
  view: { IMAGE: ['Image Preview', '화면'], WAVEFORM: ['Luma Waveform', '밝기 파형'], RGB_PARADE: ['RGB Parade', 'RGB 퍼레이드'], VECTOR_SCOPE: ['Vectorscope', '벡터스코프'], HISTOGRAM: ['Histogram', '히스토그램'] },
  channels: { COLOR: ['Color', '색'], COLOR_ALPHA: ['Color & Alpha', '색과 알파'] },
  overlap: { SHUFFLE: ['Shuffle', '비켜 놓기'], OVERWRITE: ['Overwrite', '덮어쓰기'], EXPAND: ['Expand', '뒤를 밀기'] },
  waves: { ALL: ['Waveforms On', '모두 보이기'], STRIP: ['Use Strip Option', '스트립 설정대로'], OFF: ['Waveforms Off', '보이지 않기'] }, waveStyle: { FULL: ['Full', '위아래'], HALF: ['Half', '위쪽만'] },
  overlay: { OFF: ['Off', '끔'], RECTANGLE: ['Rectangle', '사각형'], REFERENCE: ['Reference', '기준 프레임'], CURRENT: ['Current', '현재 프레임'] },
  pivot: { CENTER: ['Bounding Box Center', '둘레 상자 가운데'], MEDIAN: ['Median Point', '중앙점'], CURSOR: ['2D Cursor', '2D 커서'], INDIVIDUAL: ['Individual Origins', '각자의 원점'] },
};
/** The names of a set of choices, for `select`. */
export const named = (set) => (value) => { const n = NAMES[set]?.[value]; return n ? t(n[0], n[1]) : set === 'space' ? value : enumName(value); };

const PROPS = {
  bright: ['Bright', '밝기'], contrast: ['Contrast', '대비'], method: ['Method', '방식'], multiply: ['Multiply', '곱하기'], lift: ['Lift', '리프트'], gamma: ['Gamma', '감마'], gain: ['Gain', '게인'], offset: ['Offset', '오프셋'], power: ['Power', '파워'], slope: ['Slope', '슬로프'],
  invert_lift: ['Invert Lift', '리프트 반전'], invert_gamma: ['Invert Gamma', '감마 반전'], invert_gain: ['Invert Gain', '게인 반전'], invert_offset: ['Invert Offset', '오프셋 반전'], invert_power: ['Invert Power', '파워 반전'], invert_slope: ['Invert Slope', '슬로프 반전'],
  tonemapType: ['Type', '종류'], key: ['Key', '키'], toneOffset: ['Offset', '오프셋'], toneGamma: ['Gamma', '감마'], intensity: ['Intensity', '세기'], toneContrast: ['Contrast', '대비'], adaptation: ['Adaptation', '적응'], correction: ['Color Correction', '색 보정'], white: ['White Value', '흰색 값'],
};
export const modProp = (key) => { const n = PROPS[key]; return n ? t(n[0], n[1]) : null; };
