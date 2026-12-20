// The Effects tab of a drawing.
import { EFFECTS, effectsOf } from '../core/gpencilfx.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { enumName, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { button, colorField, emptyNote, panel, row } from './widgets.js';

const LABELS = () => ({
  size: t('Size', '크기'), samples: t('Samples', '샘플'), rotation: t('Rotation', '회전'), useDof: t('Use as Depth of Field', '피사계 심도로 쓰기'), mode: t('Mode', '방식'), factor: t('Factor', '정도'),
  lowColor: t('Low Color', '어두운 색'), highColor: t('High Color', '밝은 색'), flipX: t('Horizontal', '가로'), flipY: t('Vertical', '세로'), threshold: t('Threshold', '문턱'), selectColor: t('Select Color', '고를 색'),
  glowColor: t('Glow Color', '빛 색'), blendMode: t('Blend Mode', '섞는 방식'), opacity: t('Opacity', '불투명도'), glowUnder: t('Glow Under', '아래로 번지기'), antialias: t('Antialiasing', '안티앨리어싱'),
  rimColor: t('Rim Color', '테두리 색'), maskColor: t('Mask Color', '남길 색'), offset: t('Offset', '간격'), blur: t('Blur', '흐림'), shadowColor: t('Shadow Color', '그림자 색'), scale: t('Scale', '배율'),
  useObject: t('Turn Around an Object', '오브젝트 둘레로 돌리기'), object: t('Object', '오브젝트'), useWave: t('Wave', '물결'), orientation: t('Orientation', '방향'), amplitude: t('Amplitude', '높이'), period: t('Period', '주기'),
  phase: t('Phase', '위상'), radius: t('Radius', '반지름'), angle: t('Angle', '각도'), transparent: t('Transparent Outside', '바깥은 투명하게'),
});
const NAMES = { CUSTOM: ['Tint', '한 가지 색'], TRANSPARENT: ['Transparent', '투명'], REGULAR: ['Regular', '보통'], NORMAL: ['Normal', '보통'], GRAYSCALE: ['Grayscale', '회색조'], SEPIA: ['Sepia', '세피아'], DUOTONE: ['Duotone', '두 가지 색'], LUMINANCE: ['Luminance', '밝기'], COLOR: ['Color', '색'], HORIZONTAL: ['Horizontal', '가로'], VERTICAL: ['Vertical', '세로'], OVERLAY: ['Overlay', '오버레이'] };
/** Settings that only count with others. */
const WHEN = {
  lowColor: (e) => e.mode === 'DUOTONE' || e.mode === 'CUSTOM', highColor: (e) => e.mode === 'DUOTONE', threshold: () => true, selectColor: (e) => e.mode === 'COLOR',
  object: (e) => e.type === 'SWIRL' || e.useObject,
  orientation: (e) => e.type === 'WAVE' || e.useWave, amplitude: (e) => e.type === 'WAVE' || e.useWave, period: (e) => e.type === 'WAVE' || e.useWave, phase: (e) => e.type === 'WAVE' || e.useWave,
};

export function effectsPanel(app, obj, { num, chk, sel, pick }) {
  const label = LABELS();
  const list = effectsOf(obj);
  const rows = (e) => Object.entries(EFFECTS[e.type].props).map(([key, p]) => {
    if (WHEN[key] && !WHEN[key](e)) return null;
    if (e.type === 'BLUR' && key === 'size' && e.useDof) return null;
    const changed = (final) => app.changed(label[key], final);
    if (p.kind === 'bool') return chk(e, key, label[key]);
    if (p.kind === 'enum') return sel(e, key, p.options.map((o) => [o, NAMES[o] ? t(...NAMES[o]) : enumName(o)]), label[key]);
    if (p.kind === 'object') return pick(e, key, null, [[null, t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o !== obj).map((o) => [o.id, o.name])], label[key]);
    if (p.kind === 'color') return [row(label[key], colorField({ value: e[key], testid: `fx-${key}`, onChange: (v, final) => { e[key] = [...v.slice(0, 3), ...e[key].slice(3)]; changed(final); } })),
      key === 'shadowColor' ? num(e[key], 3, t('Shadow Opacity', '그림자 불투명도'), { min: 0, max: 1, step: 0.05, slider: true }) : null];
    if (p.kind === 'pair') return ['X', 'Y'].map((axis, i) => num(e[key], i, `${label[key]} ${axis}`, { min: p.min, max: p.max, int: p.int, step: key === 'scale' ? 0.1 : 1 }));
    return num(e, key, p.angle ? `${label[key]} (°)` : label[key], { min: p.min, max: p.max, int: p.kind === 'int', step: p.kind === 'int' || p.angle || ['amplitude', 'period'].includes(key) ? 1 : 0.05 });
  }).flat();
  const flip = (e, key, glyph, title) => h('button', { type: 'button', className: 'icon-btn', title, style: { color: e[key] ? 'var(--accent)' : '' }, dataset: { testid: `fx-${key}-${e.name}` }, onClick: () => { e[key] = !e[key]; app.changed(title, true); } }, icon(glyph, 12));
  return [
    button(t('Add Effect', '효과 추가'), (ev) => openMenuBelow(ev.currentTarget, Object.entries(EFFECTS).map(([type, spec]) => ({ label: t(spec.en, spec.ko), icon: `fx-${type.toLowerCase()}`, testid: `fx-add-${type}`, onClick: () => app.op('object.shaderfx_add', { type }) }))), { icon: 'add', className: 'block', testid: 'fx-add' }),
    ...list.map((e, i) => panel(`fx-${obj.id}-${i}`, e.name === EFFECTS[e.type].en ? t(EFFECTS[e.type].en, EFFECTS[e.type].ko) : e.name, rows(e), {
      icon: `fx-${e.type.toLowerCase()}`,
      actions: [
        flip(e, 'viewport', 'monitor', t('Show in Viewport', '뷰포트에 표시')), flip(e, 'render', 'camera-render', t('Show in Renders', '렌더에 표시')), flip(e, 'editmode', 'gpencil', t('Show While Editing', '편집 중에도 표시')),
        h('button', { type: 'button', className: 'icon-btn', title: t('More', '더 보기'), 'aria-label': t('More', '더 보기'), dataset: { testid: `fx-more-${i}` }, onClick: (ev) => {
          ev.stopPropagation();
          const item = (id, en, ko, glyph, props = {}) => ({ label: t(en, ko), icon: glyph, testid: `fx-${id}`, onClick: () => app.op(`object.shaderfx_${id}`, { shaderfx: e.name, ...props }) });
          openMenuBelow(ev.currentTarget, [
            item('copy', 'Duplicate', '복제', 'duplicate'),
            ...(i > 0 ? [item('move_up', 'Move Up', '위로', 'up'), item('move_to_index', 'Move to First', '맨 앞으로', 'home', { index: 0 })] : []), ...(i < list.length - 1 ? [item('move_down', 'Move Down', '아래로', 'down')] : []),
          ]);
        } }, icon('down', 12)),
        h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `fx-remove-${i}` }, onClick: () => app.op('object.shaderfx_remove', { shaderfx: e.name }) }, icon('close', 12)),
      ],
    })),
    list.length ? null : emptyNote(t('No effects', '효과 없음')),
  ].filter(Boolean);
}
