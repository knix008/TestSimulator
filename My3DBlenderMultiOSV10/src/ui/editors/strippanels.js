// The sequencer's right panel: everything about the active strip, and how the timeline and the preview are shown.
import { BLEND_MODES, MIX_MODES } from '../../core/stripblend.js';
import { STRIP_SPACES } from '../../core/stripcolor.js';
import { EFFECT_INPUTS, FADING, keyedValue } from '../../core/stripcomp.js';
import { STRIP_FILTERS, STRIP_FITS } from '../../core/stripsample.js';
import { STRIP_BLENDS, WIPES, inputsOf, moveStrip, newStrip, stripEnd } from '../../core/sequencer.js';
import { OVERLAP_MODES, STRIP_TAGS, followInputs, setEnd } from '../../core/stripedit.js';
import { EQ_BANDS, modernize, modifierKinds, modifierName, modifierSpec, sequenceOf } from '../../core/stripops.js';
import { PROXY_SIZES, PROXY_STORAGES, TIME_CODES, defaultProxy, proxySource } from '../../core/stripproxy.js';
import { segmentSpeed } from '../../core/striptime.js';
import { deleteKey, insertKey } from '../../core/anim.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, propName, t } from '../i18n.js';
import { openMenuBelow } from '../menus.js';
import { button, noteLine, numField, panel, row, select, textField, toggle } from '../widgets.js';
import { curveWidget } from '../curvewidget.js';
import { stripCurves } from '../stripcurves.js';
import { openMixdown } from '../stripsoundops.js';
import { TAG_COLORS, kindIcon, kindName, modProp, named } from '../striplabels.js';

const hex = (c) => `#${c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('')}`;
const unhex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
/** Strips keep their colours as the screen shows them. */
export const plainColor = ({ value, onChange, testid }) => h('input', { type: 'color', className: 'color-field', value: hex(value), dataset: testid ? { testid } : undefined, onInput: (e) => onChange(unhex(e.target.value), false), onChange: (e) => onChange(unhex(e.target.value), true) });

/** Colours that go past white: what is picked is the hue, the number beside it how strong. */
function wideColor(value, max, onChange) {
  const top = Math.max(1, ...value);
  return h('span', { className: 'wide-color' }, plainColor({ value: value.map((x) => x / top), onChange: (c, f) => onChange(c.map((x) => x * top), f) }),
    numField({ value: top, step: 0.05, min: 1, max, onChange: (k, f) => onChange(value.map((x) => (x / top) * k), f) }));
}

const FADES = [['IN_OUT', 'In and Out', '들어오고 나가기'], ['IN', 'In', '들어오기'], ['OUT', 'Out', '나가기'], ['CURSOR_FROM', 'From Playhead', '재생 헤드부터'], ['CURSOR_TO', 'To Playhead', '재생 헤드까지']];
export const fadeItems = (app, after = () => {}) => FADES.map(([type, en, ko]) => ({ label: t(en, ko), icon: 'seq-fade', testid: `seq-fade-${type}`, onClick: () => { app.op('sequencer.fades_add', { type }); after(); } }));

export function stripPanels(app, api) {
  const { seq, now, redraw, rebuild } = api;
  const s = api.selected();
  if (!s) return [noteLine(t('Select a strip', '스트립을 선택하세요'))];
  const modern = s.v === 2;
  const picture = s.type !== 'SOUND';
  const effect = Boolean(EFFECT_INPUTS[s.type]);
  const done = (label, final = true) => { app.changed(label, final); redraw(); };
  const put = (key, label, again = false) => (v, final = true) => { s[key] = v; done(label, final); if (again && final) rebuild(); };
  const local = () => now() - s.start + (s.animOffset ?? 0);

  // ── a value with its key
  const keyDot = (path, names = [path]) => {
    const curves = names.map((n) => s.anim?.fcurves?.[n]).filter((k) => k?.length);
    const on = curves.some((k) => k.some((q) => Math.abs(q.f - local()) < 0.5));
    return h('button', {
      type: 'button', className: `icon-btn key-dot${curves.length ? ' keyed' : ''}${on ? ' on' : ''}`, title: on ? t('Take the key out at this frame', '이 프레임의 키 지우기') : t('Set a key at this frame', '이 프레임에 키 넣기'), dataset: { testid: `seq-key-${path}` },
      onClick: () => {
        modernize(s);
        for (const n of names) {
          if (!on) insertKey(s, n, local(), keyedValue(s, n, now(), n.split('.').reduce((v, k) => v?.[k], s) ?? 0));
          else { deleteKey(s, n, local()); if (s.anim?.fcurves && !s.anim.fcurves[n]?.length) delete s.anim.fcurves[n]; }
        }
        done(t('Strip Keyframe', '스트립 키프레임'));
        rebuild();
      },
    }, icon('keyframe', 11));
  };
  const holder = (path) => { const parts = path.split('.'); const last = parts.pop(); return [parts.reduce((v, k) => v[k], s), last]; };
  /** A number that can be keyed: while it has keys, typing makes one here. */
  const num = (path, label, { def = 0, testid = `seq-${path}`, unit = 1, keys = true, ...extra } = {}) => {
    const [box, key] = holder(path);
    const value = keyedValue(s, path, now(), box[key] ?? def) * unit;
    const field = numField({ value, step: 0.05, testid, ...extra, onChange: (v, final) => {
      const x = v / unit;
      if (s.anim?.fcurves?.[path]?.length) insertKey(s, path, local(), x); else box[key] = x;
      done(label, final);
    } });
    return row(label, field, keys ? keyDot(path) : null);
  };
  const flag = (key, label, { def = false, again = false, testid = `seq-${key}`, on = null } = {}) => row('', toggle({ value: Boolean(s[key] ?? def), label, testid, onChange: (v) => { s[key] = v; on?.(v); done(label); if (again) rebuild(); } }));
  const pick = (key, label, options, set, { def = options[0], again = false, testid = `seq-${key}` } = {}) => row(label, select({ value: s[key] ?? def, options, nameOf: named(set), testid, onChange: put(key, label, again) }));
  const color = (path, label) => {
    const [box, key] = holder(path);
    const names = [0, 1, 2].map((i) => `${path}.${i}`);
    const value = box[key].map((x, i) => keyedValue(s, names[i], now(), x));
    return row(label, plainColor({ value, testid: `seq-${path}`, onChange: (c, f) => {
      if (names.some((n) => s.anim?.fcurves?.[n]?.length)) c.forEach((x, i) => insertKey(s, names[i], local(), x)); else box[key] = c;
      done(label, f);
    } }), keyDot(path, names));
  };
  const tool = (name, title, onClick, testid, on = false) => h('button', { type: 'button', className: `icon-btn${on ? ' on' : ''}`, title, dataset: testid ? { testid } : undefined, onClick }, icon(name, 13));
  const run = (id, props) => () => { app.op(id, props); rebuild(); };
  const act = (id, label, name, props = {}, testid = undefined) => button(label, run(id, props), { icon: name, testid, className: 'wide' });
  const pair = (...items) => h('div', { className: 'btn-pair' }, ...items);
  const says = (text, testid) => h('span', { className: 'seq-says', dataset: testid ? { testid } : undefined }, text);
  const backwards = () => { s.total ??= Math.max(1, Math.round(s.length * (s.speed ?? 1) + (s.offset ?? 0))); };
  const out = [];
  const add = (id, title, name, rows, more = {}) => out.push(panel(id, title, rows, { icon: name, ...more }));

  // ── the strip itself
  add('seq-strip', kindName(s.type), kindIcon(s.type), [
    row(t('Name', '이름'), textField({ value: s.name, testid: 'seq-name', onChange: put('name', t('Name', '이름')) })),
    row(t('Color Tag', '색 표'), h('span', { className: 'tag-row' }, STRIP_TAGS.map((tag) => h('button', { type: 'button', className: `tag-dot${(s.tag ?? 'NONE') === tag ? ' on' : ''}`, style: { background: TAG_COLORS[tag] ?? 'transparent' }, title: tag === 'NONE' ? t('No color', '색 없음') : t(`Color ${Number(tag.slice(-2))}`, `색 ${Number(tag.slice(-2))}`), dataset: { testid: `seq-tag-${tag}` }, onClick: run('sequencer.strip_color_tag_set', { color: tag }) }, tag === 'NONE' ? icon('close', 9) : null)))),
    ...(modern ? [] : [button(t('Use All Settings', '모든 설정 쓰기'), () => { modernize(s); done(t('Use All Settings', '모든 설정 쓰기')); rebuild(); }, { icon: 'sync', className: 'wide', testid: 'seq-modernize', title: t('This strip is from an older file. Its picture stays; more settings appear.', '이전 파일의 스트립입니다. 그림은 그대로이고 설정이 더 나타납니다.') })]),
  ], { actions: [
    tool(s.mute ? 'eye-off' : 'eye', t('Mute', '음소거·숨김'), () => { s.mute = !s.mute; done(t('Mute', '음소거·숨김')); rebuild(); }, 'seq-mute', s.mute),
    tool(s.lock ? 'lock' : 'unlock', t('Lock', '잠금'), () => { s.lock = !s.lock; done(t('Lock', '잠금')); rebuild(); }, 'seq-lock', s.lock),
  ] });

  // ── what each type has of its own
  if (s.type === 'COLOR') add('seq-color', t('Color', '색'), 'color', [color('color', t('Color', '색'))]);
  if (s.type === 'TEXT' && (!modern || s.plain)) add('seq-text', t('Text', '텍스트'), 'text', [
    row(t('Text', '내용'), textField({ value: s.text, testid: 'seq-text', onChange: put('text', t('Text', '내용')) })), num('size', t('Size', '크기'), { step: 0.01, min: 0.01, keys: false }), color('color', t('Color', '색')),
    button(t('Use Text Styles', '글자 꾸미기 쓰기'), () => {
      // The size was a share of the picture's height.
      const size = Math.round((s.size ?? 0.1) * app.doc.render.height);
      modernize(s);
      const own = { ...s };
      Object.assign(s, newStrip('TEXT', own), { size });
      delete s.plain;
      done(t('Use Text Styles', '글자 꾸미기 쓰기'));
      rebuild();
    }, { icon: 'text', className: 'wide', testid: 'seq-text-modern' }),
  ]);
  if (s.type === 'TEXT' && modern && !s.plain) {
    const area = h('textarea', { className: 'text-field seq-textarea', rows: 3, spellcheck: false, dataset: { testid: 'seq-text' }, onKeydown: (e) => e.stopPropagation(), onInput: (e) => { s.text = e.target.value; done(t('Text', '내용'), false); }, onChange: (e) => { s.text = e.target.value; done(t('Text', '내용')); } });
    area.value = s.text ?? '';
    const style = h('span', { className: 'btn-pair' }, ['bold', 'italic'].map((k) => h('button', { type: 'button', className: `btn style-${k}${s[k] ? ' primary' : ''}`, dataset: { testid: `seq-${k}` }, onClick: () => { s[k] = !s[k]; done(t('Text Style', '글자 모양')); rebuild(); } }, k === 'bold' ? t('Bold', '굵게') : t('Italic', '기울임'))));
    const on = (key, label) => ({ closed: !s[key], actions: [h('input', { type: 'checkbox', checked: Boolean(s[key]), title: label, dataset: { testid: `seq-${key}` }, onChange: (e) => { s[key] = e.target.checked; done(label); rebuild(); } })] });
    const font = app.fontPicker(s);
    font.querySelector('[data-testid=text-font-file]')?.replaceWith(button(t('File...', '파일...'), run('sequencer.change_font'), { icon: 'open', title: t('Load a font file for the selected text strips', '선택한 텍스트 스트립에 글꼴 파일 열기'), testid: 'seq-font-file' }));
    const alpha = (key) => num(key, t('Opacity', '불투명도'), { def: 1, min: 0, max: 1 });
    add('seq-text', t('Text', '텍스트'), 'text', [
      area,
      button(api.writing() ? t('Stop Writing', '쓰기 마치기') : t('Write in the Preview (Tab)', '화면에서 쓰기 (Tab)'), () => api.write(!api.writing()), { icon: 'rename', className: 'wide', testid: 'seq-text-edit' }),
      font, row(t('Style', '모양'), style), num('size', t('Size', '크기'), { step: 1, min: 1, max: 2000 }), color('color', t('Color', '색')), alpha('colorAlpha'),
    ]);
    add('seq-text-layout', t('Layout', '배치'), 'grid', [
      num('place.0', t('Location X', '위치 X'), { step: 0.01, testid: 'seq-place-0' }), num('place.1', t('Location Y', '위치 Y'), { step: 0.01, testid: 'seq-place-1' }),
      pick('alignX', t('Alignment', '정렬'), ['LEFT', 'CENTER', 'RIGHT'], 'side'), pick('anchorX', t('Anchor X', '기준 X'), ['LEFT', 'CENTER', 'RIGHT'], 'side'), pick('anchorY', t('Anchor Y', '기준 Y'), ['TOP', 'CENTER', 'BOTTOM'], 'side'),
      num('wrapWidth', t('Wrap Width', '줄바꿈 폭'), { min: 0, max: 1, step: 0.01 }), num('lineSpacing', t('Line Spacing', '줄 간격'), { def: 1, min: 0, max: 10 }),
    ]);
    add('seq-text-shadow', t('Shadow', '그림자'), 'shaded', [color('shadowColor', t('Color', '색')), alpha('shadowAlpha'), num('shadowAngle', t('Angle', '각도'), { step: 5 }), num('shadowOffset', t('Offset', '거리'), { step: 0.01, min: 0 }), num('shadowBlur', t('Blur', '흐림'), { step: 0.01, min: 0, max: 1 })], on('shadow', t('Shadow', '그림자')));
    add('seq-text-outline', t('Outline', '외곽선'), 'mod-wire', [color('outlineColor', t('Color', '색')), alpha('outlineAlpha'), num('outlineWidth', t('Width', '폭'), { step: 0.01, min: 0, max: 1 })], on('outline', t('Outline', '외곽선')));
    add('seq-text-box', t('Box', '상자'), 'object', [color('boxColor', t('Color', '색')), alpha('boxAlpha'), num('boxMargin', t('Margin', '여백'), { step: 0.005, min: 0, max: 1 }), num('boxRoundness', t('Roundness', '둥글기'), { step: 0.05, min: 0, max: 1 })], on('box', t('Box', '상자')));
  }
  const sourcePick = (key, label, list) => row(label, select({ value: s[key] ?? '', options: [...(list.some((x) => x.id === s[key]) ? [] : [[s[key] ?? '', t('(missing)', '(없음)')]]), ...list.map((x) => [x.id, x.name])], testid: `seq-${key}`, onChange: put(key, label, true) }));
  const source = t('Source', '원본');
  if (s.type === 'IMAGE') add('seq-source', source, 'image', [sourcePick('image', t('Image', '이미지'), app.doc.images)]);
  if (s.type === 'MOVIE' || s.type === 'CLIP') add('seq-source', source, kindIcon(s.type), [
    sourcePick('clip', t('Clip', '클립'), (app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND')),
    ...(s.type === 'CLIP' ? [flag('undistort', t('Undistorted', '왜곡 없애기')), flag('stabilize', t('Stabilized', '흔들림 없애기'))] : []),
  ]);
  if (s.type === 'SOUND') add('seq-source', source, 'sound', [sourcePick('clip', t('Sound', '소리'), (app.doc.clips ?? []).filter((c) => c.kind !== 'IMAGES'))]);
  if (s.type === 'MASK') add('seq-source', source, 'mask', [sourcePick('mask', t('Mask', '마스크'), app.doc.masks ?? [])]);
  if (s.type === 'SCENE') {
    const scenes = app.doc.scenes ?? [];
    const shown = scenes.find((x) => x.id === s.scene)?.state ?? app.doc;
    const cameras = (shown.objects ?? []).filter((o) => o.type === 'CAMERA');
    add('seq-scene', t('Scene', '장면'), 'scene', [sourcePick('scene', t('Scene', '장면'), scenes), ...(modern ? [
      pick('sceneInput', t('Input', '입력'), ['CAMERA', 'SEQUENCER'], 'input', { again: true }),
      ...(s.sceneInput === 'SEQUENCER' ? [num('volume', t('Volume', '음량'), { def: 1, min: 0, max: 100 })]
        : [row(t('Camera', '카메라'), select({ value: s.camera ?? '', options: [['', t('Active Camera', '활성 카메라')], ...cameras.map((c) => [c.id, c.name])], testid: 'seq-camera', onChange: put('camera', t('Camera', '카메라')) }))]),
    ] : [])]);
  }
  if (s.type === 'MULTICAM') add('seq-multicam', t('Multicam', '멀티캠'), 'camera', [
    num('source', t('Show Channel', '보여 줄 채널'), { def: 1, int: true, step: 1, min: 1, max: 127 }),
    h('div', { className: 'cam-grid' }, Array.from({ length: Math.min(9, Math.max(1, s.channel - 1)) }, (_, i) => h('button', { type: 'button', className: `btn${s.source === i + 1 ? ' primary' : ''}`, title: t(`Cut to channel ${i + 1}`, `채널 ${i + 1} 로 자르기`), dataset: { testid: `seq-cam-${i + 1}` }, onClick: () => api.cameraTo(i + 1) }, String(i + 1)))),
    noteLine(t('Press 1 to 9 while it plays or stands: from the playhead on it shows that channel.', '재생 중이나 멈춘 채로 1~9 를 누르면 재생 헤드부터 그 채널을 보여 줍니다.')),
  ]);
  if (s.type === 'META') add('seq-meta', t('Meta Strip', '메타 스트립'), 'join', [num('speed', t('Speed', '속도'), { def: 1, min: 0.01, max: 100, keys: false }), num('volume', t('Volume', '음량'), { def: 1, min: 0, max: 10 }), button(t('Open (Tab)', '열기 (Tab)'), api.metaToggle, { icon: 'import', testid: 'seq-meta-open', className: 'wide' })]);

  if (effect) {
    const inputs = inputsOf(s).map((id) => seq().strips.find((x) => x.id === id)?.name ?? '?');
    const rows = [
      row(t('Type', '종류'), select({ value: s.type, options: Object.keys(EFFECT_INPUTS).filter((k) => EFFECT_INPUTS[k] === EFFECT_INPUTS[s.type]), nameOf: kindName, testid: 'seq-effect-type', onChange: (type) => { app.op('sequencer.change_effect_type', { type }); rebuild(); } })),
      ...inputs.map((name, i) => row(t(`Input ${i + 1}`, `입력 ${i + 1}`), says(name))),
    ];
    if (inputs.length === 2) rows.push(act('sequencer.swap_inputs', t('Swap Inputs', '입력 맞바꾸기'), 'seq-swap'));
    if (modern && FADING.has(s.type)) {
      rows.push(row('', toggle({ value: s.fadeRule !== 'MANUAL', label: t('Default Fade', '저절로 넘어가기'), testid: 'seq-default-fade', onChange: (v) => { if (v) delete s.fadeRule; else { s.fadeRule = 'MANUAL'; s.fader ??= 0; } done(t('Default Fade', '저절로 넘어가기')); rebuild(); } })));
      if (s.fadeRule === 'MANUAL') rows.push(num('fader', t('Effect Fader', '넘어간 정도'), { min: 0, max: 1 }));
    }
    if (s.type === 'WIPE') {
      const old = !modern || s.oldWipe;
      rows.push(pick('wipe', t('Shape', '모양'), WIPES, 'wipe', { testid: 'seq-wipe-kind' }));
      if (!old) rows.push(pick('direction', t('Direction', '방향'), ['OUT', 'IN'], 'direction'));
      rows.push(num('angle', t('Angle', '각도'), { step: 5, min: old ? -360 : -90, max: old ? 360 : 90 }), num('soft', t('Soft Edge', '부드러운 가장자리'), { min: 0, max: 1 }));
    }
    if (s.type === 'COLORMIX') rows.push(pick('mixMode', t('Blend Mode', '혼합 방식'), [...new Set([...MIX_MODES, 'ADD', 'SUBTRACT'])], 'blend', { def: 'OVERLAY' }), num('factor', t('Factor', '계수'), { def: 1, min: 0, max: 1 }));
    if (s.type === 'GLOW') rows.push(num('threshold', t('Threshold', '문턱값'), { min: 0, max: 1 }), num('clamp', t('Clamp', '상한'), { min: 0, max: 1 }), num('boost', t('Boost Factor', '세기'), { min: 0, max: 10 }), num('radius', t('Blur Distance', '번짐 거리'), { min: 0.5, max: 20, step: 0.5 }), num('quality', t('Quality', '품질'), { int: true, step: 1, min: 1, max: 5, keys: false }), flag('onlyBoost', t('Only Boost', '번진 빛만')));
    if (s.type === 'GAUSSIAN_BLUR') rows.push(num('sizeX', t('Size X', '크기 X'), { step: 1, min: 0 }), num('sizeY', t('Size Y', '크기 Y'), { step: 1, min: 0 }));
    if (s.type === 'TRANSFORM') {
      rows.push(pick('resample', t('Interpolation', '보간'), ['NONE', 'BILINEAR', 'BICUBIC'], 'filter', { def: 'BILINEAR' }), pick('translationUnit', t('Units', '단위'), ['PERCENT', 'PIXELS'], 'unit'), num('translateStartX', t('Position X', '위치 X'), { step: 1 }), num('translateStartY', t('Position Y', '위치 Y'), { step: 1 }), flag('uniformScale', t('Uniform Scale', '같은 비율'), { again: true }),
        num('scaleStartX', s.uniformScale ? t('Scale', '크기') : t('Scale X', '크기 X'), { def: 1 }), ...(s.uniformScale ? [] : [num('scaleStartY', t('Scale Y', '크기 Y'), { def: 1 })]), num('rotationStart', t('Rotation', '회전'), { step: 1 }));
    }
    if (s.type === 'SPEED') {
      const own = { MULTIPLY: () => num('speedFactor', t('Multiply Factor', '배속'), { def: 1 }), FRAME_NUMBER: () => num('speedFrame', t('Frame Number', '프레임 번호'), { step: 1 }), LENGTH: () => num('speedLength', t('Length (%)', '길이 (%)'), { step: 1, min: 0, max: 100 }) }[s.speedControl];
      rows.push(pick('speedControl', t('Speed Control', '속도 방식'), ['STRETCH', 'MULTIPLY', 'FRAME_NUMBER', 'LENGTH'], 'speed', { again: true }), ...(own ? [own()] : []), flag('interpolate', t('Mix Frames Between', '사이 프레임 섞기')));
    }
    add('seq-effect', t('Effect', '효과'), kindIcon(s.type), rows);
  }

  // ── how it is laid over the rest
  const fades = () => pair(button(t('Add Fades', '페이드 넣기'), (e) => openMenuBelow(e.currentTarget, fadeItems(app, rebuild)), { icon: 'seq-fade', testid: 'seq-fades' }), button(t('Clear', '지우기'), run('sequencer.fades_clear'), { icon: 'delete', testid: 'seq-fades-clear' }));
  const oldFades = () => [num('fadeIn', t('Fade In', '서서히 나타남'), { int: true, step: 1, min: 0, keys: false }), num('fadeOut', t('Fade Out', '서서히 사라짐'), { int: true, step: 1, min: 0, keys: false })];
  const placed = modern || !FADING.has(s.type);
  if (picture && placed) add('seq-compositing', t('Compositing', '합성'), 'mod-boolean', [
    row(t('Blend', '혼합'), select({ value: s.blend ?? 'ALPHA', options: modern ? BLEND_MODES : STRIP_BLENDS, nameOf: named('blend'), testid: 'seq-blend', onChange: put('blend', t('Blend', '혼합')) })), num('opacity', t('Opacity', '불투명도'), { def: 1, min: 0, max: 1 }),
    ...(modern && !s.fadeIn && !s.fadeOut ? [] : oldFades()), fades(),
  ]);
  if (picture && placed && s.type !== 'ADJUSTMENT') {
    const { width: W, height: H } = app.doc.render;
    const step = modern ? 1 : 0.01;
    add('seq-transform', t('Transform', '변환'), 'tool-transform', [
      ...(modern ? [pick('filter', t('Filter', '필터'), STRIP_FILTERS, 'filter'), ...(['IMAGE', 'MOVIE', 'SCENE', 'CLIP'].includes(s.type) ? [pick('fit', t('Fit', '맞춤'), STRIP_FITS, 'fit')] : [])] : []),
      num('x', t('Position X', '위치 X'), { unit: modern ? W : 1, step }), num('y', t('Position Y', '위치 Y'), { unit: modern ? H : 1, step }),
      ...(modern ? [num('scaleX', t('Scale X', '크기 X'), { def: 1 }), num('scaleY', t('Scale Y', '크기 Y'), { def: 1 })] : []),
      ...(modern && (s.scale ?? 1) === 1 && !s.anim?.fcurves?.scale ? [] : [num('scale', t('Scale', '크기'), { def: 1, min: 0.01 })]),
      num('rotation', t('Rotation', '회전'), { step: 1 }),
      ...(modern ? [num('pivot.0', t('Origin X', '원점 X'), { def: 0.5, min: 0, max: 1, testid: 'seq-pivot-0' }), num('pivot.1', t('Origin Y', '원점 Y'), { def: 0.5, min: 0, max: 1, testid: 'seq-pivot-1' })] : []),
      flag('flipX', t('Mirror X', '좌우 뒤집기')), flag('flipY', t('Mirror Y', '상하 뒤집기')),
      act('sequencer.strip_transform_clear', t('Clear Transform', '위치·크기 되돌리기'), 'reset', {}, 'seq-transform-clear'),
    ]);
    s.crop ??= [0, 0, 0, 0];
    const size = api.sourceSize(s);
    add('seq-crop', t('Crop', '잘라내기'), 'tool-box', [t('Left', '왼쪽'), t('Right', '오른쪽'), t('Top', '위'), t('Bottom', '아래')].map((label, i) => {
      const unit = modern ? size[i < 2 ? 0 : 1] : 1;
      return num(`crop.${i}`, label, { unit, step, min: 0, max: unit, testid: `seq-crop-${i}` });
    }), { closed: !s.crop.some(Boolean) });
  }
  if (modern && picture) {
    const filed = ['IMAGE', 'MOVIE', 'CLIP'].includes(s.type);
    add('seq-look', t('Color Handling', '색 처리'), 'palette', [
      ...(filed && s.type !== 'CLIP' ? [row(t('Color Space', '색 공간'), select({ value: s.colorSpace ?? 'sRGB', options: Object.keys(STRIP_SPACES), nameOf: named('space'), testid: 'seq-colorSpace', onChange: put('colorSpace', t('Color Space', '색 공간')) }))] : []),
      ...(filed ? [pick('alphaMode', t('Alpha Mode', '알파 방식'), ['STRAIGHT', 'PREMUL'], 'alpha')] : []),
      num('saturation', t('Saturation', '채도'), { def: 1, min: 0, max: 20 }), num('multiply', t('Multiply', '곱하기'), { def: 1, min: 0, max: 20 }), flag('multiplyAlpha', t('Multiply Alpha', '알파도 곱하기')), flag('useFloat', t('Convert to Float', '실수로 계산'), { again: true }),
      // Pictures of whole numbers have no linear space to go to.
      ...(s.useFloat || s.type === 'SCENE' ? [flag('linearModifiers', t('Modifiers in Linear Space', '모디파이어를 선형 공간에서'))] : []),
    ], { closed: true });
    add('seq-video', t('Video', '영상'), 'video', [num('strobe', t('Strobe', '스트로브'), { def: 1, min: 1, max: 30, step: 1 }), flag('reverse', t('Reverse Frames', '거꾸로 재생'), { on: backwards }), ...(s.type === 'MOVIE' || s.type === 'CLIP' ? [flag('deinterlace', t('Deinterlace', '인터레이스 풀기'))] : [])], { closed: !(s.reverse || s.deinterlace || s.strobe > 1) });
  }

  // ── sound
  if (s.type === 'SOUND' || s.type === 'MOVIE') {
    const heard = s.type === 'SOUND' || s.sound !== false;
    const reach = modern ? 2 : 1;
    add('seq-sound', t('Sound', '소리'), 'sound', [
      ...(s.type === 'MOVIE' ? [flag('sound', t('Play Its Own Sound', '자체 소리 재생'), { def: true, again: true })] : []),
      ...(heard ? [num('volume', t('Volume', '음량'), { def: 1, min: 0, max: 100 }), num('pan', t('Pan (-1 left, 1 right)', '좌우 (-1 왼쪽, 1 오른쪽)'), { min: -reach, max: reach })] : []),
      ...(heard && modern ? [num('pitch', t('Pitch', '음높이'), { def: 1, min: 0.1, max: 10 }), num('soundOffset', t('Sound Offset (s)', '소리 밀기 (초)'), { step: 0.01, keys: false }), flag('keepPitch', t('Preserve Pitch', '속도가 달라도 음높이 유지')), flag('mono', t('Mono', '모노'))] : []),
      ...(modern && s.type === 'SOUND' ? [flag('reverse', t('Play Backwards', '거꾸로 재생'), { on: backwards })] : []),
      flag('showWaveform', t('Display Waveform', '파형 보이기'), { def: true }),
      ...(s.type === 'SOUND' ? [...(modern ? [] : oldFades()), fades()] : []),
    ]);
  }

  // ── time
  const timed = ['MOVIE', 'SOUND', 'SCENE', 'IMAGE', 'CLIP', 'MASK', 'META'].includes(s.type);
  const move = t('Move Strip', '스트립 이동');
  add('seq-time', t('Time', '시간'), 'clock', [
    row(t('Channel', '채널'), numField({ value: s.channel, int: true, step: 1, min: 1, max: modern ? 128 : 8, testid: 'seq-channel', onChange: (v, f) => { moveStrip(seq(), s, s.start, v); done(move, f); } })),
    row(t('Start', '시작'), numField({ value: s.start, int: true, step: 1, testid: 'seq-start', onChange: (v, f) => { moveStrip(seq(), s, v); followInputs(seq()); done(move, f); } })),
    row(t('Length', '길이'), numField({ value: s.length, int: true, step: 1, min: 1, testid: 'seq-length', onChange: (v, f) => { setEnd(s, s.start + v); followInputs(seq()); done(t('Length', '길이'), f); } })),
    row(t('End', '끝'), says(`${stripEnd(s)}  (${api.clock(s.length)})`, 'seq-end')),
    ...(timed && !s.retime ? [row(t('Skip at Start', '앞에서 건너뛰기'), numField({ value: s.offset ?? 0, int: true, step: 1, testid: 'seq-offset', onChange: (v, f) => { s.offset = v; done(t('Skip at Start', '앞에서 건너뛰기'), f); } }))] : []),
    ...(timed && !s.retime && s.type !== 'META' ? [num('speed', t('Speed', '속도'), { def: 1, min: 0.01, max: 100, keys: false })] : []),
    ...(s.total ? [row(t('Content', '내용 길이'), says(t(`${s.total} frames`, `${s.total} 프레임`)))] : []),
    ...(s.link ? [act('sequencer.disconnect', t('Disconnect', '연결 끊기'), 'seq-unlink')] : []),
  ]);
  if (timed && s.type !== 'META') {
    const keys = s.retime ?? [];
    const speeds = keys.slice(0, -1).map((k, i) => row(t(`Part ${i + 1} (%)`, `구간 ${i + 1} (%)`), segmentSpeed(keys, i) > 0
      ? numField({ value: Math.round(segmentSpeed(keys, i) * 10000) / 100, step: 5, min: 0.1, max: 10000, testid: `seq-retime-${i}`, onChange: (speed, f) => { if (f) { app.op('sequencer.retiming_segment_speed_set', { speed, key: String(i) }); rebuild(); } } })
      : says(t('Standing still', '멈춤'))));
    const few = keys.length < 3;
    add('seq-retime', t('Retiming', '속도 키'), 'seq-speed', [
      ...speeds,
      pair(button(t('Add Key', '키 넣기'), run('sequencer.retiming_key_add'), { icon: 'key', testid: 'seq-retime-add' }), button(t('Freeze', '정지'), run('sequencer.retiming_freeze_frame_add', { duration: 24 }), { icon: 'seq-freeze', testid: 'seq-retime-freeze' })),
      pair(button(t('Transition', '전환'), run('sequencer.retiming_transition_add', { duration: 12 }), { icon: 'mod-curves', disabled: few, testid: 'seq-retime-transition' }), button(t('Delete Key', '키 삭제'), run('sequencer.retiming_key_delete'), { icon: 'delete', disabled: few, testid: 'seq-retime-delete' })),
      ...(keys.length ? [act('sequencer.retiming_reset', t('Reset', '되돌리기'), 'reset', {}, 'seq-retime-reset')] : []),
    ], { closed: !keys.length });
  }

  // ── modifiers
  if (picture ? placed : modern) {
    const stack = (s.modifiers ??= []);
    const label = t('Strip Modifier', '스트립 모디파이어');
    const commit = (what = label) => { done(what); rebuild(); };
    const blocks = stack.map((m, i) => {
      const spec = modifierSpec(m);
      if (!spec) return null;
      const id = (key) => `seq-mod-${i}-${key}`;
      const set = (key, again = true) => (v, f = true) => { m[key] = v || (typeof v === 'number' || typeof v === 'boolean' ? v : null); done(label, f); if (again && f) rebuild(); };
      const rows = [];
      if (m.v === 2 && s.type !== 'SOUND') {
        rows.push(row(t('Mask Input', '마스크 입력'), select({ value: m.maskKind ?? 'STRIP', options: ['STRIP', 'ID'], nameOf: named('mask'), testid: id('maskKind'), onChange: set('maskKind') })));
        const none = ['', t('None', '없음')];
        if (m.maskKind === 'ID') rows.push(row(t('Mask', '마스크'), select({ value: m.maskId ?? '', options: [none, ...(app.doc.masks ?? []).map((x) => [x.id, x.name])], testid: id('maskId'), onChange: set('maskId') })), row(t('Mask Time', '마스크 시간'), select({ value: m.maskTime ?? 'RELATIVE', options: ['RELATIVE', 'ABSOLUTE'], nameOf: named('maskTime'), testid: id('maskTime'), onChange: set('maskTime') })));
        else rows.push(row(t('Mask', '마스크'), select({ value: m.maskStrip ?? '', options: [none, ...seq().strips.filter((x) => x !== s && x.type !== 'SOUND').map((x) => [x.id, x.name])], testid: id('maskStrip'), onChange: set('maskStrip') })));
      }
      if (['RGB', 'HSV', 'EQ'].includes(spec.curves)) {
        if (spec.curves === 'EQ') rows.push(row(t('Graphs', '그래프'), select({ value: ['SIMPLE', 'SIMPLE', 'DOUBLE', 'TRIPLE'][m.bands?.length ?? 0], options: ['SIMPLE', ...Object.keys(EQ_BANDS)], nameOf: named('graphs'), testid: id('graphs'), onChange: (graphs) => { app.op('sequencer.strip_modifier_equalizer_redefine', { graphs, index: i }); rebuild(); } })));
        // A split equalizer has a curve for each stretch of pitches.
        if (m.bands?.length) m.bands.forEach((band, k) => rows.push(stripCurves(band, 'EQ', `${s.id}-${i}-${k}`, (f) => done(label, f), [band.low, band.high])));
        else rows.push(stripCurves(m, spec.curves, `${s.id}-${i}`, (f) => done(label, f)));
      }
      else if (spec.curves) rows.push(curveWidget({ id: `${s.id}-${i}`, type: 'strip', values: m }, (f) => done(label, f)));
      else for (const [key, p] of Object.entries(spec.props)) {
        if (p.when && m[p.when[0]] !== p.when[1]) continue;
        const name = (m.v === 2 ? modProp(key) : null) ?? propName(key);
        if (p.options) rows.push(row(name, select({ value: m[key], options: p.options, nameOf: named(key), testid: id(key), onChange: set(key) })));
        else if (typeof p.def === 'boolean') rows.push(row('', toggle({ value: m[key], label: name, testid: id(key), onChange: set(key, false) })));
        else if (p.color) rows.push(row(name, p.max > 1 ? wideColor(m[key], p.max, set(key, false)) : plainColor({ value: m[key], testid: id(key), onChange: set(key, false) })));
        else rows.push(num(`modifiers.${i}.${key}`, name, { step: p.step, min: p.min, max: p.max, testid: id(key), keys: modern }));
      }
      return h('div', { className: 'seq-mod', dataset: { testid: `seq-mod-${i}` } }, h('div', { className: 'seq-mod-head' }, icon(spec.icon ?? (s.type === 'SOUND' ? 'mod-equalizer' : 'modifier'), 13), textField({ value: m.name ?? nameOf(spec), testid: id('name'), onChange: (v) => { const name = v.trim(); if (name && name !== nameOf(spec)) m.name = name; else delete m.name; if (m.name) m.name = modifierName(s, i); commit(t('Rename Strip Modifier', '스트립 모디파이어 이름')); } }),
        tool(m.mute ? 'eye-off' : 'eye', t('Show or hide', '켜기·끄기'), () => { m.mute = !m.mute; commit(); }, `seq-mod-mute-${i}`),
        tool('up', t('Move up', '위로'), () => { if (i) { app.op('sequencer.strip_modifier_move', { index: i, direction: 'UP' }); rebuild(); } }, `seq-mod-up-${i}`),
        tool('delete', t('Remove', '제거'), () => { app.op('sequencer.strip_modifier_remove', { index: i }); rebuild(); }, `seq-mod-remove-${i}`)), ...rows);
    });
    add('seq-modifiers', t('Modifiers', '모디파이어'), 'modifier', [
      ...blocks.filter(Boolean),
      button(t('Add Modifier', '모디파이어 추가'), (e) => openMenuBelow(e.currentTarget, Object.entries(modifierKinds(s)).map(([type, spec]) => ({ label: nameOf(spec), icon: spec.icon ?? (type === 'SOUND_EQUALIZER' ? 'mod-equalizer' : 'modifier'), testid: `seq-mod-add-${type}`, onClick: run('sequencer.strip_modifier_add', { type }) }))), { icon: 'add', testid: 'seq-mod-add', className: 'wide' }),
      ...(stack.length && api.picked().length > 1 ? [act('sequencer.strip_modifier_copy', t('Copy to Selected Strips', '선택한 스트립에 복사'), 'copy')] : []),
    ]);
  }

  // ── proxies
  if (proxySource(s)) {
    const p = { ...defaultProxy(), ...s.proxy };
    const set = (key, value, label) => { s.proxy = { ...p, [key]: value }; done(label); rebuild(); };
    const built = api.frames.builtSizes(s);
    const root = app.doc.sequence;
    const own = root.proxyStorage === 'PER_STRIP';
    const folder = t('Folder', '폴더');
    add('seq-proxy', t('Proxy', '프록시'), 'proxy', [
      row('', toggle({ value: s.useProxy !== false, label: t('Use in the Preview', '미리보기에 쓰기'), testid: 'seq-useProxy', onChange: (v) => { s.useProxy = v; done(t('Use in the Preview', '미리보기에 쓰기')); } })),
      row(t('Storage', '저장 위치'), select({ value: root.proxyStorage ?? 'PROJECT', options: PROXY_STORAGES, nameOf: named('storage'), testid: 'seq-proxyStorage', onChange: (v) => { root.proxyStorage = v; done(t('Storage', '저장 위치')); rebuild(); } })),
      row(folder, textField({ value: (own ? p.folder : root.proxyFolder) ?? '', placeholder: 'BL_proxy', testid: 'seq-proxyFolder', onChange: (v) => { if (own) set('folder', v, folder); else { root.proxyFolder = v; done(folder); rebuild(); } } })),
      row(t('Sizes (%)', '크기 (%)'), h('span', { className: 'btn-pair' }, PROXY_SIZES.map((size) => h('button', { type: 'button', className: `btn${p.sizes.includes(size) ? ' primary' : ''}`, title: built.includes(size) ? t('Built', '만들어짐') : t('Not built yet', '아직 없음'), dataset: { testid: `seq-proxy-${size}` }, onClick: () => set('sizes', p.sizes.includes(size) ? p.sizes.filter((x) => x !== size) : [...p.sizes, size].sort((a, b) => a - b), t('Sizes', '크기')) }, String(size))))),
      row(t('Built', '만들어진 것'), says(built.length ? built.map((x) => `${x}%`).join(', ') : t('None', '없음'), 'seq-proxy-built')),
      row(t('Quality', '품질'), numField({ value: p.quality, int: true, step: 5, min: 0, max: 100, testid: 'seq-proxyQuality', onChange: (v, f) => { p.quality = v; s.proxy = { ...p }; done(t('Quality', '품질'), f); } })),
      ...(s.type === 'MOVIE' ? [row(t('Time Code', '타임코드'), select({ value: p.timecode, options: TIME_CODES, nameOf: named('timecode'), testid: 'seq-timecode', onChange: (v) => set('timecode', v, t('Time Code', '타임코드')) }))] : []),
      row('', toggle({ value: p.overwrite, label: t('Overwrite', '있으면 덮어쓰기'), testid: 'seq-proxyOverwrite', onChange: (v) => set('overwrite', v, t('Overwrite', '있으면 덮어쓰기')) })),
      act('sequencer.rebuild_proxy', t('Build Proxies', '프록시 만들기'), 'proxy', {}, 'seq-proxy-build'),
    ], { closed: true });
  }
  return out;
}

/** How the timeline and the preview are shown, and how strips snap. */
export function viewPanels(app, api) {
  const { state, redraw, rebuild } = api;
  const root = sequenceOf(app.doc);
  const changed = (key, again) => { api.viewChanged(key); redraw(); if (again) rebuild(); };
  const flag = (key, label, again = false) => row('', toggle({ value: Boolean(state[key]), label, testid: `seq-view-${key}`, onChange: (v) => { state[key] = v; changed(key, again); } }));
  const pick = (key, label, options, set, again = false) => row(label, select({ value: state[key], options, ...(set ? { nameOf: named(set) } : {}), testid: `seq-view-${key}`, onChange: (v) => { state[key] = v; changed(key, again); } }));
  const num = (key, label, extra) => row(label, numField({ value: state[key], testid: `seq-view-${key}`, ...extra, onChange: (v) => { state[key] = v; changed(key); } }));
  const int = { int: true, step: 1 };
  const overlay = state.overlay === 'OFF' ? [] : [
    num('overlayFrame', state.overlayLock ? t('Frame', '프레임') : t('Frame Offset', '프레임 차이'), int), flag('overlayLock', t('Stay at One Frame', '한 프레임에 고정'), true),
    ...(state.overlay === 'RECTANGLE' ? [['overlayL', t('Left', '왼쪽')], ['overlayR', t('Right', '오른쪽')], ['overlayB', t('Bottom', '아래')], ['overlayT', t('Top', '위')]].map(([k, l]) => num(k, l, { step: 0.05, min: 0, max: 1 })) : []),
  ];
  const shared = (key, label, control) => row(label, control((v) => { if (key === 'colorSpace') root[key] = v; else app.doc.render[key] = v; app.changed(label, true); redraw(); }));
  const go = (id, label, name, testid) => button(label, () => app.op(id), { icon: name, className: 'wide', testid });
  return [
    panel('seq-view-preview', t('Preview', '화면'), [
      pick('display', t('Show', '보기'), ['IMAGE', 'WAVEFORM', 'RGB_PARADE', 'VECTOR_SCOPE', 'HISTOGRAM'], 'view'), pick('channels', t('Channels', '채널'), ['COLOR', 'COLOR_ALPHA'], 'channels'),
      pick('size', t('Resolution', '해상도'), [['AUTO', t('Automatic', '자동')], ['25', '25%'], ['50', '50%'], ['75', '75%'], ['100', '100%']]), flag('proxies', t('Use Proxies', '프록시 쓰기')),
      num('channel', t('Up to Channel', '이 채널까지'), { ...int, min: 0, max: 128 }), num('zebra', t('Zebra (%)', '과노출 줄무늬 (%)'), { int: true, step: 5, min: 0, max: 110 }), flag('missing', t('Show What Is Missing', '없는 원본 표시')),
    ], { icon: 'eye' }),
    panel('seq-view-overlay', t('Preview Overlays', '화면 덧그림'), [
      flag('gizmo', t('Handles on the Picture', '그림 위 핸들')), flag('outline', t('Image Outline', '그림 테두리')), flag('cursor', t('2D Cursor', '2D 커서')), flag('safe', t('Safe Areas', '안전 영역')), flag('safeCenter', t('Center-Cut Safe Areas', '가운데 안전 영역')),
      pick('overlay', t('Frame Overlay', '다른 프레임 겹치기'), ['OFF', 'RECTANGLE', 'REFERENCE', 'CURRENT'], 'overlay', true), ...overlay,
    ], { icon: 'overlay' }),
    panel('seq-view-snap', t('Snapping', '스냅'), [
      flag('snap', t('Snap Strips', '스트립 스냅')), num('snapDistance', t('Distance (px)', '거리 (px)'), { ...int, min: 0, max: 50 }), flag('snapStrips', t('Strip Edges', '스트립 끝')), flag('snapFrame', t('Playhead', '재생 헤드')), flag('snapHold', t('Hold Offsets', '내용의 끝')), flag('snapMarkers', t('Markers', '마커')), flag('snapKeys', t('Retiming Keys', '속도 키')), flag('snapRange', t('Frame Range', '프레임 범위')),
      flag('snapNoMuted', t('Ignore Muted Strips', '꺼진 스트립 무시')), flag('snapNoSound', t('Ignore Sound Strips', '소리 스트립 무시')), flag('snapPlayhead', t('Playhead to Strips', '재생 헤드를 스트립에')),
      flag('snapPreview', t('Snap in the Preview', '화면에서 스냅')), flag('snapBorders', t('Preview Borders', '화면 테두리')), flag('snapCenter', t('Preview Center', '화면 가운데')), flag('snapOthers', t('Other Strips', '다른 스트립')),
      pick('overlap', t('Overlap', '겹칠 때'), OVERLAP_MODES, 'overlap'), pick('pivotPoint', t('Pivot Point', '회전 중심'), ['CENTER', 'MEDIAN', 'CURSOR', 'INDIVIDUAL'], 'pivot'),
    ], { icon: 'snap', closed: true }),
    panel('seq-view-timeline', t('Timeline', '타임라인'), [
      flag('seconds', t('Show Seconds', '초로 보기')), flag('channelList', t('Channels', '채널 목록')), flag('markers', t('Markers', '마커')), flag('syncMarkers', t('Markers Move Along', '마커도 함께 이동')), pick('waves', t('Waveforms', '파형'), ['ALL', 'STRIP', 'OFF'], 'waves'), pick('waveStyle', t('Waveform Shape', '파형 모양'), ['HALF', 'FULL'], 'waveStyle'),
      flag('names', t('Names', '이름')), flag('sources', t('Sources', '원본 이름')), flag('durations', t('Durations', '길이')), flag('offsets', t('Offsets', '잘린 부분')), flag('tags', t('Color Tags', '색 표')), flag('curves', t('Opacity and Volume Curves', '불투명도·음량 커브')), flag('thumbnails', t('Thumbnails', '작은 그림')), flag('retiming', t('Retiming Keys', '속도 키')), flag('grid', t('Grid', '눈금')),
    ], { icon: 'ed-timeline', closed: true }),
    panel('seq-view-cache', t('Cache', '캐시'), [
      flag('cache', t('Keep Finished Frames', '완성한 프레임 보관')), num('cacheLimit', t('Limit (MB)', '한도 (MB)'), { int: true, step: 64, min: 16, max: 8192 }), flag('prefetch', t('Prefetch Frames', '앞 프레임 미리 만들기')), flag('cacheLine', t('Show on the Timeline', '타임라인에 표시')),
      row(t('Held', '보관 중'), h('span', { className: 'seq-says', dataset: { testid: 'seq-cache-held' } }, api.cacheSays())), go('sequencer.refresh_all', t('Clear Cache', '캐시 비우기'), 'delete', 'seq-cache-clear'),
    ], { icon: 'data', closed: true }),
    panel('seq-view-output', t('Output', '출력'), [
      shared('useSequencer', '', (set) => toggle({ value: Boolean(app.doc.render.useSequencer), label: t('Render the Sequence', '렌더할 때 시퀀스 쓰기'), testid: 'seq-useSequencer', onChange: set })),
      shared('colorSpace', t('Work In', '작업 공간'), (set) => select({ value: root?.colorSpace ?? 'sRGB', options: ['sRGB', 'Linear Rec.709'], nameOf: named('space'), testid: 'seq-space', onChange: set })),
      go('sequencer.export_video', t('Export Video', '동영상 내보내기'), 'video', 'seq-out-video'), go('sequencer.export_frames', t('Export Pictures', '그림으로 내보내기'), 'image', 'seq-out-frames'), button(t('Export Sound', '소리 내보내기'), () => openMixdown(app), { icon: 'sound', className: 'wide', testid: 'seq-out-sound' }), go('sequencer.export_subtitles', t('Export Subtitles', '자막 내보내기'), 'text', 'seq-out-subtitles'),
    ], { icon: 'output', closed: true }),
  ];
}
