// Texture data blocks in the interface: the Texture tab of the Properties editor (choose, name, colour, preview), the row that gives a texture to
// something, and the textures of a particle system with the shape of its children.
import { CHILD_KINKS, defaultChildShape } from '../core/childshape.js';
import { activeObject } from '../core/doc.js';
import { CHILD_INFLUENCES, SLOT_BLENDS, SLOT_COORDS, SLOT_INFLUENCES, defaultSlot } from '../core/particletex.js';
import { TEXTURE_COLOURS, TEXTURE_PROPS, TEXTURE_TYPES, defaultRamp, findTexture, rampColour, textureReady, textureSampler } from '../core/textures.js';
import { activeTexture, addTexture, textureUsers } from '../core/textureuse.js';
import { curveWidget } from './curvewidget.js';
import { h } from './dom.js';
import { enumName, t } from './i18n.js';
import { icon } from './icons.js';
import { rampField } from './nodefields.js';
import { button, emptyNote, noteLine, numField, panel, row, select, textField, toggle as plainToggle, vecField } from './widgets.js';

const toggle = (spec) => { const el = plainToggle(spec); el.addEventListener('change', (e) => e.target.blur(), true); return el; };

const LABELS = {
  progression: ['Progression', '진행 방식'], blendAxis: ['Direction', '방향'], cloudColour: ['Colors', '색'], noiseBasis: ['Noise Basis', '노이즈 바탕'], noiseType: ['Noise Type', '노이즈 종류'], noiseSize: ['Size', '크기'], noiseDepth: ['Depth', '깊이'],
  distortedBy: ['Distorted By', '비트는 노이즈'], distortAmount: ['Distortion', '비틀기'], turbulence: ['Turbulence', '난류'], marbleType: ['Pattern', '무늬'], stucciType: ['Pattern', '무늬'], woodType: ['Pattern', '무늬'], waveShape: ['Wave', '물결'],
  musgraveType: ['Type', '종류'], dimension: ['Dimension', '차원'], lacunarity: ['Lacunarity', '촘촘함'], octaves: ['Octaves', '옥타브'], offset: ['Offset', '오프셋'], gain: ['Gain', '게인'], noiseIntensity: ['Intensity', '세기'],
  metric: ['Distance', '거리 재기'], exponent: ['Exponent', '지수'], colouring: ['Coloring', '색칠'], weight1: ['Feature Weight 1', '1번째 점 가중치'], weight2: ['Feature Weight 2', '2번째 점 가중치'], weight3: ['Feature Weight 3', '3번째 점 가중치'], weight4: ['Feature Weight 4', '4번째 점 가중치'],
  image: ['Image', '이미지'], interpolate: ['Interpolation', '보간'], filter: ['Filter', '필터'], flipAxes: ['Flip X/Y', 'X/Y 바꾸기'], useAlpha: ['Use Alpha', '알파 사용'], calculateAlpha: ['Calculate Alpha', '색으로 알파 계산'], invertAlpha: ['Invert Alpha', '알파 반전'],
  extension: ['Extension', '바깥쪽'], repeatX: ['Repeat X', '되풀이 X'], repeatY: ['Repeat Y', '되풀이 Y'], mirrorX: ['Mirror X', '거울 X'], mirrorY: ['Mirror Y', '거울 Y'], checkerEven: ['Even Tiles', '짝수 칸'], checkerOdd: ['Odd Tiles', '홀수 칸'], checkerGap: ['Gap', '틈'],
  cropMinX: ['Crop Minimum X', '자르기 최소 X'], cropMinY: ['Crop Minimum Y', '자르기 최소 Y'], cropMaxX: ['Crop Maximum X', '자르기 최대 X'], cropMaxY: ['Crop Maximum Y', '자르기 최대 Y'],
  clamp: ['Clamp', '범위 제한'], factorRed: ['Red', '빨강'], factorGreen: ['Green', '초록'], factorBlue: ['Blue', '파랑'], brightness: ['Brightness', '밝기'], contrast: ['Contrast', '대비'], saturation: ['Saturation', '채도'],
  // What a texture changes about particles.
  time: ['Emission Time', '나오는 때'], life: ['Lifetime', '수명'], density: ['Density', '밀도'], size: ['Size', '크기'], velocity: ['Velocity', '속도'], field: ['Force Fields', '역장'], gravity: ['Gravity', '중력'], damp: ['Damping', '감쇠'],
  length: ['Length', '길이'], clump: ['Clump', '뭉치기'], kinkAmp: ['Kink Amplitude', '꼬임 진폭'], kinkFreq: ['Kink Frequency', '꼬임 빈도'], rough: ['Roughness', '거칠기'], twist: ['Twist', '비틀기'],
};
const label = (key) => t(...LABELS[key]);
const CHOICES = {
  BLEND: ['Blend', '그러데이션'], CLOUDS: ['Clouds', '구름'], DISTORTED_NOISE: ['Distorted Noise', '비튼 노이즈'], IMAGE: ['Image or Movie', '이미지·동영상'], MAGIC: ['Magic', '매직'], MARBLE: ['Marble', '대리석'], MUSGRAVE: ['Musgrave', '머스그레이브'], NOISE: ['Noise', '노이즈'], STUCCI: ['Stucci', '스투코'], VORONOI: ['Voronoi', '보로노이'], WOOD: ['Wood', '나무'],
  EASING: ['Easing', '부드럽게'], QUADRATIC: ['Quadratic', '2차'], DIAGONAL: ['Diagonal', '대각선'], SPHERICAL: ['Spherical', '구형'], QUADRATIC_SPHERE: ['Quadratic Sphere', '2차 구형'], RADIAL: ['Radial', '방사형'], HORIZONTAL: ['Horizontal', '가로'], VERTICAL: ['Vertical', '세로'],
  GRAYSCALE: ['Grayscale', '회색조'], COLOR: ['Color', '색'], SOFT_NOISE: ['Soft', '부드럽게'], HARD_NOISE: ['Hard', '딱딱하게'],
  BLENDER_ORIGINAL: ['Smooth Original', '부드러운 원본'], ORIGINAL_PERLIN: ['Original Perlin', '원본 펄린'], IMPROVED_PERLIN: ['Improved Perlin', '개선된 펄린'], VORONOI_F1: ['Voronoi F1', '보로노이 F1'], VORONOI_F2: ['Voronoi F2', '보로노이 F2'], VORONOI_F3: ['Voronoi F3', '보로노이 F3'], VORONOI_F4: ['Voronoi F4', '보로노이 F4'], VORONOI_F2_F1: ['Voronoi F2−F1', '보로노이 F2−F1'], VORONOI_CRACKLE: ['Voronoi Crackle', '보로노이 금'], CELL_NOISE: ['Cells', '셀'],
  SOFT: ['Soft', '부드럽게'], SHARP: ['Sharp', '날카롭게'], SHARPER: ['Sharper', '더 날카롭게'], SIN: ['Sine', '사인'], SAW: ['Saw', '톱니'], TRI: ['Triangle', '삼각'], PLASTIC: ['Plastic', '플라스틱'], WALL_IN: ['Wall In', '안으로 파인 벽'], WALL_OUT: ['Wall Out', '밖으로 나온 벽'],
  BANDS: ['Bands', '띠'], RINGS: ['Rings', '고리'], BANDNOISE: ['Band Noise', '띠와 노이즈'], RINGNOISE: ['Ring Noise', '고리와 노이즈'],
  MULTIFRACTAL: ['Multifractal', '멀티프랙털'], RIDGED_MULTIFRACTAL: ['Ridged Multifractal', '능선 멀티프랙털'], HYBRID_MULTIFRACTAL: ['Hybrid Multifractal', '혼합 멀티프랙털'], FBM: ['fBM', 'fBM'], HETERO_TERRAIN: ['Hetero Terrain', '불균일 지형'],
  DISTANCE: ['Actual Distance', '실제 거리'], DISTANCE_SQUARED: ['Distance Squared', '거리 제곱'], MANHATTAN: ['Manhattan', '맨해튼'], CHEBYCHEV: ['Chebychev', '체비쇼프'], MINKOVSKY_HALF: ['Minkowski ½', '민코프스키 ½'], MINKOVSKY_FOUR: ['Minkowski 4', '민코프스키 4'], MINKOVSKY: ['Minkowski', '민코프스키'],
  INTENSITY: ['Intensity', '세기'], POSITION: ['Position', '위치'], POSITION_OUTLINE: ['Position and Outline', '위치와 윤곽'], POSITION_OUTLINE_INTENSITY: ['Position, Outline and Intensity', '위치·윤곽·세기'],
  BOX: ['Box', '상자'], EWA: ['EWA', 'EWA'], FELINE: ['FELINE', 'FELINE'], AREA: ['Area', '영역'], EXTEND: ['Extend', '가장자리 늘이기'], CLIP: ['Clip', '잘라내기'], CLIP_CUBE: ['Clip Cube', '정육면체로 잘라내기'], REPEAT: ['Repeat', '되풀이'], CHECKER: ['Checker', '체커'],
  EASE: ['Ease', '부드럽게'], CARDINAL: ['Cardinal', '카디널'], LINEAR: ['Linear', '선형'], B_SPLINE: ['B-Spline', 'B-스플라인'], CONSTANT: ['Constant', '일정'], NEAR: ['Near', '가까운 쪽'], FAR: ['Far', '먼 쪽'], CW: ['Clockwise', '시계 방향'], CCW: ['Counterclockwise', '반시계 방향'],
  GLOBAL: ['Global', '글로벌'], OBJECT: ['Object', '오브젝트'], UV: ['UV', 'UV'], ORCO: ['Generated', '원래 모양'], STRAND: ['Strand / Particle', '가닥/파티클'],
  SOFT_LIGHT: ['Soft Light', '소프트 라이트'], LINEAR_LIGHT: ['Linear Light', '선형 라이트'], DIFFERENCE: ['Difference', '차이'],
  RGB: ['RGB', 'RGB'], HSV: ['HSV', 'HSV'], HSL: ['HSL', 'HSL'],
  NONE: ['None', '없음'], CURL: ['Curl', '말기'], WAVE: ['Wave', '물결'], BRAID: ['Braid', '땋기'], SPIRAL: ['Spiral', '나선'], HUE: ['Hue', '색상'], SATURATION: ['Saturation', '채도'], VALUE: ['Value', '명도'],
};
const named = (ids) => ids.map((id) => [id, CHOICES[id] ? t(...CHOICES[id]) : enumName(id)]);
export const textureTypeName = (type) => (CHOICES[type] ? t(...CHOICES[type]) : type);

const tool = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 13));
/** Has the Properties editor an element is in show a tab. */
const show = (el, tab) => el.dispatchEvent(new CustomEvent('show-tab', { bubbles: true, detail: tab }));

/**
 * The row that gives `holder[key]` a texture: the list, a new one, and the way to its settings. `more`: choices besides the textures of the document.
 */
export function textureRow(app, holder, key, { more = [], name = t('Texture', '텍스처'), testid = `prop-${key}` } = {}) {
  const list = app.doc.textures ?? [];
  const now = findTexture(app.doc, holder[key]);
  const choose = select({ value: holder[key] ?? '', testid, options: [['', t('(none)', '(없음)')], ...more, ...list.map((x) => [x.id, x.name])], onChange: (v) => { holder[key] = v; if (findTexture(app.doc, v)) app.doc.activeTexture = v; choose.blur(); app.changed(name, true); } });
  const make = () => { const block = addTexture(app.doc); app.doc.activeTexture = block.id; holder[key] = block.id; app.changed(t('New Texture', '새 텍스처'), true); };
  return row(name, h('div', { className: 'pick-tools' }, choose, tool('add', t('New texture', '새 텍스처'), `${testid}-new`, make), tool('texture', t('Texture settings', '텍스처 설정'), `${testid}-open`, (e) => { const { currentTarget } = e; if (app.doc.activeTexture !== now.id) app.op('texture.select', { id: now.id }); show(currentTarget, 'texture'); }, !now)));
}

const PREVIEW = 120;
/** The texture over the square from −1 to 1, as light on the screen. */
function paintPreview(canvas, app, block, alpha) {
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(PREVIEW, PREVIEW);
  const look = textureSampler(app.doc, null, block);
  const byte = (v) => Math.round(Math.max(0, Math.min(1, v)) ** (1 / 2.2) * 255);
  for (let y = 0, o = 0; y < PREVIEW; y++) {
    for (let x = 0; x < PREVIEW; x++, o += 4) {
      const c = look?.(((x + 0.5) / PREVIEW) * 2 - 1, 1 - ((y + 0.5) / PREVIEW) * 2, 0);
      if (!c) continue;
      image.data[o] = byte(c.r); image.data[o + 1] = byte(c.g); image.data[o + 2] = byte(c.b);
      image.data[o + 3] = alpha ? Math.round(Math.max(0, Math.min(1, c.a)) * 255) : 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** The Texture tab. `state`: what the tab remembers while it is open. */
export function textureTab(app, state) {
  const doc = app.doc;
  const block = activeTexture(doc);
  const list = doc.textures ?? [];
  const head = panel('tx-list', t('Textures', '텍스처'), [
    block ? row(t('Texture', '텍스처'), select({ value: block.id, testid: 'texture-choose', options: list.map((x) => [x.id, x.name]), onChange: (v) => app.op('texture.select', { id: v }) })) : emptyNote(t('No textures', '텍스처 없음')),
    block ? row(t('Name', '이름'), textField({ value: block.name, testid: 'texture-name', onChange: (name) => app.op('texture.rename', { id: block.id, name }) })) : null,
    h('div', { className: 'btn-row even' },
      button(t('New', '새로 만들기'), () => app.op('texture.new', { type: block?.type ?? 'CLOUDS' }), { icon: 'add', testid: 'texture-new' }),
      button(t('Open Image', '이미지 열기'), () => app.op('image.open'), { icon: 'open', testid: 'texture-open-image' }),
      button(t('Duplicate', '복제'), () => app.op('texture.duplicate', { id: block.id }), { icon: 'duplicate', testid: 'texture-duplicate', disabled: !block }),
      button(t('Delete', '삭제'), () => app.op('texture.delete', { id: block.id }), { icon: 'delete', testid: 'texture-delete', disabled: !block })),
  ], { icon: 'texture' });
  if (!block) return [head];

  const canvas = h('canvas', { width: PREVIEW, height: PREVIEW, className: 'texture-preview', dataset: { testid: 'texture-preview' } });
  const draw = () => paintPreview(canvas, app, block, state.textureAlpha);
  const changed = (name, final) => { draw(); app.changed(name, final); };
  const field = (key, p) => {
    if (p.when && !p.when(block)) return null;
    const value = block[key] ?? p.def;
    const put = (v, final = true) => { if (v === p.def) delete block[key]; else block[key] = v; changed(label(key), final); };
    const testid = `texture-${key}`;
    if (p.picture) return row(label(key), select({ value: value ?? '', testid, options: [['', t('(none)', '(없음)')], ...doc.images.map((i) => [i.id, i.name])], onChange: put }));
    if (p.options) { const el = select({ value, testid, options: named(p.options), onChange: (v) => { el.blur(); put(v); } }); return row(label(key), el); }
    if (typeof p.def === 'boolean') return toggle({ value, label: label(key), testid, onChange: put });
    return row(label(key), numField({ value, step: p.step, min: p.min, max: p.max, int: p.int, testid, onChange: put }));
  };
  const rows = (specs) => Object.entries(specs).map(([key, p]) => (key === 'ramp' ? null : field(key, p)));
  const type = select({ value: block.type, testid: 'texture-type', options: named(TEXTURE_TYPES), onChange: (v) => { type.blur(); block.type = v; changed(t('Type', '종류'), true); } });
  draw();

  const ramp = block.ramp;
  const way = (key, options, name) => { const el = select({ value: ramp[key], testid: `texture-ramp-${key}`, options, onChange: (v) => { el.blur(); ramp[key] = v; changed(name, true); } }); return row(name, el); };
  const used = textureUsers(doc).filter(([holder, key]) => holder[key] === block.id).map(([, , who]) => who);
  return [head,
    panel('tx-preview', t('Preview', '미리보기'), [canvas, toggle({ value: Boolean(state.textureAlpha), label: t('Show Alpha', '알파 보기'), testid: 'texture-alpha', onChange: (v) => { state.textureAlpha = v; draw(); } }),
      textureReady(block) ? null : noteLine(t('Choose a picture to see this texture.', '이 텍스처를 보려면 이미지를 고르십시오.'))]),
    panel('tx-settings', textureTypeName(block.type), [row(t('Type', '종류'), type), ...rows(TEXTURE_PROPS[block.type]),
      block.type === 'NOISE' ? noteLine(t('A different value at every place, the same each time.', '자리마다 다른 값이며 언제나 같은 값이 나옵니다.')) : null]),
    panel('tx-colours', t('Colors', '색'), [...rows(TEXTURE_COLOURS),
      toggle({ value: Boolean(ramp?.use), label: t('Color Ramp', '컬러 램프'), testid: 'texture-ramp', onChange: (v) => { if (ramp) ramp.use = v; else block.ramp = defaultRamp(); changed(t('Color Ramp', '컬러 램프'), true); } }),
      ...(ramp?.use ? [
        rampField({ id: block.id, type: 'TEXTURE', values: ramp }, (f) => rampColour(ramp, f), { changed, reshape: () => app.changed(t('Color Ramp', '컬러 램프'), true) }),
        way('color_mode', named(['RGB', 'HSV', 'HSL']), t('Color Mode', '색 방식')),
        ramp.color_mode === 'RGB' ? way('interpolation', named(['EASE', 'CARDINAL', 'LINEAR', 'B_SPLINE', 'CONSTANT']), t('Interpolation', '보간')) : way('hue_interpolation', named(['NEAR', 'FAR', 'CW', 'CCW']), t('Hue', '색조 경로')),
      ] : [])]),
    panel('tx-users', t('Used By', '쓰는 곳'), used.length ? used.map((who) => noteLine(who)) : [noteLine(t('Nothing yet. Choose it in a modifier, a force field, a particle system or a brush.', '아직 없습니다. 모디파이어, 역장, 파티클 시스템, 브러시에서 고르십시오.'))])];
}

// ─────────────── particle systems

/** How the children of a system are shaped. */
export function childShapePanel(app, system, index, { num }) {
  if (!system.children) return null;
  const usual = defaultChildShape();
  const n = (key, name, spec) => num(system, key, name, { step: 0.05, ...spec, def: usual[key], testid: `child-${key}` });
  const pick = (key, ids, name) => { const el = select({ value: system[key] ?? usual[key], testid: `child-${key}`, options: named(ids), onChange: (v) => { el.blur(); system[key] = v; app.changed(name, true); } }); return row(name, el); };
  const kinked = (system.kink ?? 'NONE') !== 'NONE';
  const spiral = system.kink === 'SPIRAL';
  const flag = (key, name) => h('div', null, toggle({ value: Boolean(system[key]), label: name, testid: `child-${key}`, onChange: (v) => { system[key] = v; if (v && key.endsWith('ByCurve')) system[key.replace('ByCurve', 'Curve')] ??= usual[key.replace('ByCurve', 'Curve')]; app.changed(name, true); } }));
  const line = (key, name) => h('div', { className: 'curve-row' }, h('div', { className: 'note-line' }, name), curveWidget({ id: `child-${index}`, type: key, values: system }, (final) => app.changed(name, final), { single: true, field: key }));
  return panel(`ps-children-${index}`, t('Shape of Children', '자식 모양'), [
    n('childLength', t('Length', '길이'), { min: 0, max: 1 }),
    flag('clumpByCurve', t('Clump by Curve', '뭉치기를 커브로')),
    ...(system.clumpByCurve ? [line('clumpCurve', t('Clump Curve', '뭉치기 커브'))] : [n('clump', t('Clump', '뭉치기'), { min: -1, max: 1 }), n('clumpShape', t('Clump Shape', '뭉치는 모양'), { min: -0.99, max: 0.99 })]),
    flag('clumpNoise', t('Clump Noise', '뭉치기 노이즈')), system.clumpNoise ? n('clumpNoiseSize', t('Clump Noise Size', '뭉치기 노이즈 크기'), { min: 0.00001, step: 0.1 }) : null,
    n('twist', t('Twist', '비틀기'), { step: 0.1 }), flag('twistByCurve', t('Twist by Curve', '비틀기를 커브로')), system.twistByCurve ? line('twistCurve', t('Twist Curve', '비틀기 커브')) : null,
    flag('roughByCurve', t('Roughness by Curve', '거칠기를 커브로')), system.roughByCurve ? line('roughCurve', t('Roughness Curve', '거칠기 커브')) : null,
    n('rough', t('Roughness', '거칠기'), { min: 0 }), n('roughSize', t('Roughness Size', '거칠기 크기'), { min: 0.01, step: 0.1 }),
    ...(system.roughByCurve ? [] : [
    n('roughRandom', t('Random Roughness', '무작위 거칠기'), { min: 0 }), n('roughRandomSize', t('Random Size', '무작위 크기'), { min: 0.01, step: 0.1 }), n('roughThreshold', t('Threshold', '임계값'), { min: 0, max: 1 }),
    n('roughEnd', t('End Roughness', '끝 거칠기'), { min: 0 }), n('roughEndShape', t('End Shape', '끝 모양'), { min: 0, max: 10, step: 0.1 }),
    ]),
    pick('kink', CHILD_KINKS, t('Kink', '꼬임')),
    ...(kinked ? [pick('kinkAxis', ['X', 'Y', 'Z'], t('Kink Axis', '꼬임 축')), n('kinkAmplitude', t('Amplitude', '진폭'), {}), ...(spiral ? [n('kinkAmplitudeRandom', t('Amplitude Random', '진폭 무작위'), { min: 0, max: 1 }), n('kinkAxisRandom', t('Axis Random', '축 무작위'), { min: 0, max: 1 }), n('kinkSteps', t('Extra Steps', '더하는 단계'), { min: 1, max: 1000, step: 1, precision: 0 })] : [n('kinkClump', t('Amplitude Clump', '뭉친 곳의 진폭'), { min: 0, max: 1 })]), n('kinkFrequency', t('Frequency', '빈도'), { step: 0.5 }), n('kinkShape', t('Kink Shape', '꼬임 모양'), { min: -0.99, max: 0.99 }), spiral ? null : n('kinkFlat', t('Flatness', '납작하게'), { min: 0, max: 1 })] : []),
  ], { closed: true });
}

/** The textures of a system: each with its coordinates and what it changes, by how much. */
export function particleTexturePanel(app, system, index, { num, objectChoices }) {
  const slots = system.textures ?? [];
  const hair = system.kind === 'HAIR';
  const uvs = (activeObject(app.doc)?.data?.uvLayers ?? []).map((l) => [l.name, l.name]);
  const usual = defaultSlot();
  const slotPanel = (slot, i) => {
    const id = (key) => `slot-${index}-${i}-${key}`;
    const pick = (key, options, name) => { const el = select({ value: slot[key] ?? usual[key] ?? '', testid: id(key), options, onChange: (v) => { el.blur(); slot[key] = v || (key === 'object' ? null : ''); app.changed(name, true); } }); return row(name, el); };
    const three = (key, name) => [h('div', { className: 'note-line' }, name), vecField({ value: [...(slot[key] ?? usual[key])], step: 0.1, testid: id(key), onChange: (v, final) => { slot[key] = v; app.changed(name, final); } })];
    const coords = slot.coords ?? 'UV';
    // What can be changed: those of the particle itself, and those of children when there are any.
    const influences = Object.entries(SLOT_INFLUENCES).filter(([key, s]) => (!s.on || s.on === system.kind) && (!CHILD_INFLUENCES.includes(key) || system.children > 0 || slot[key]));
    const on = (key) => (key === 'time' ? slot.time ?? true : Boolean(slot[key]));
    return h('div', { className: 'sub-panel', dataset: { testid: `slot-${index}-${i}` } },
      h('div', { className: 'sub-head' }, h('span', { className: 'name' }, `${i + 1}. ${findTexture(app.doc, slot.texture)?.name ?? t('(none)', '(없음)')}`), h('span', { className: 'panel-actions' },
        tool('up', t('Move up', '위로'), id('up'), () => app.op('particle.texture_slot_move', { system: index, index: i, by: -1 }), i === 0),
        tool('down', t('Move down', '아래로'), id('down'), () => app.op('particle.texture_slot_move', { system: index, index: i, by: 1 }), i === slots.length - 1),
        tool('copy', t('Copy its settings', '설정 복사'), id('copy'), () => app.op('texture.slot_copy', { system: index, index: i })),
        tool('paste', t('Paste settings', '설정 붙여넣기'), id('paste'), () => app.op('texture.slot_paste', { system: index, index: i })),
        tool('close', t('Remove', '제거'), id('remove'), () => app.op('particle.texture_slot_remove', { system: index, index: i })))),
      h('div', null, toggle({ value: slot.use !== false, label: t('Use', '사용'), testid: id('use'), onChange: (v) => { slot.use = v; app.changed(t('Use', '사용'), true); } })),
      textureRow(app, slot, 'texture', { testid: id('texture') }),
      pick('coords', named(SLOT_COORDS), t('Coordinates', '좌표')),
      coords === 'OBJECT' ? pick('object', objectChoices(true).map(([v, name]) => [v ?? '', name]), t('Object', '오브젝트')) : null,
      coords === 'UV' ? pick('uv', [['', t('(active)', '(활성)')], ...uvs], t('UV Map', 'UV 맵')) : null,
      ...['X', 'Y', 'Z'].map((a) => pick(`axis${a}`, named(['NONE', 'X', 'Y', 'Z']), t(`${a} From`, `${a}에 쓸 축`))),
      ...three('offset', t('Offset', '오프셋')), ...three('scale', t('Scale', '크기')),
      pick('blend', named(SLOT_BLENDS), t('Blend', '혼합 방식')), num(slot, 'value', t('Default Value', '기본값'), { step: 0.05, min: 0, max: 1, def: 1, testid: id('value') }),
      h('div', { className: 'note-line' }, t('What It Changes', '바꾸는 것')),
      ...influences.flatMap(([key, s]) => [
        h('div', null, toggle({ value: on(key), label: label(key), testid: id(key), onChange: (v) => { slot[key] = v; app.changed(label(key), true); } })),
        on(key) ? num(slot, `${key}Factor`, t('Strength', '세기'), { step: 0.05, min: s.both || key === 'time' ? -1 : 0, max: 1, def: 1, testid: id(`${key}Factor`) }) : null]));
  };
  return panel(`ps-textures-${index}`, t('Textures', '텍스처'), [
    ...slots.map(slotPanel),
    button(t('Add Texture', '텍스처 추가'), () => app.op('particle.texture_slot_add', { system: index }), { icon: 'add', className: 'block', testid: `slot-add-${index}` }),
    hair && slots.length ? noteLine(t('A hair has no life of its own: length, density and the shape of children can be changed.', '헤어에는 수명이 없어 길이, 밀도, 자식 모양만 바꿀 수 있습니다.')) : null,
  ], { closed: !slots.length });
}
