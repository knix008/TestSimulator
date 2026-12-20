// Rows of the Properties editor that choose, keep and take away named settings (core/scenepresets.js), and the settings that came with them: the white a
// render is looked at with, threads of one scene, and the areas of a camera's picture that are safe.
import { SAFE_DEFAULTS, SCENE_PRESETS, presetList, presetOfNow } from '../core/scenepresets.js';
import { PLAIN_WHITE } from '../core/whiteview.js';
import { askOp } from './askop.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { numField, row, select, toggle } from './widgets.js';

const small = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 12));

/** One row: the preset the settings are now, a button that keeps them and one that forgets an own one. */
export function presetRow(app, kind, label = t('Preset', '프리셋')) {
  const now = presetOfNow(app.ctx, kind);
  const list = presetList(app.ctx, kind);
  const { op } = SCENE_PRESETS[kind];
  const name = (p) => t(p.en, p.ko);
  return row(label, h('div', { className: 'btn-row', style: { display: 'flex', gap: '3px', alignItems: 'center' } },
    h('div', { style: { flex: '1 1 0', minWidth: '0', display: 'flex' } }, select({ value: now?.name ?? '', options: [...(now ? [] : [['', t('(own settings)', '(직접 설정)')]]), ...list.map((p) => [p.name, name(p)])], testid: `scene-preset-${kind}`, onChange: (v) => { if (v) app.op('render.preset_apply', { kind, name: v }); } })),
    small('add', t('Keep These Settings…', '이 설정 저장…'), `scene-preset-add-${kind}`, () => askOp(app, op, { height: kind === 'camera' ? 200 : 160, values: { name: '' }, after: () => app.invalidate() })),
    small('remove', t('Remove This Preset', '이 프리셋 제거'), `scene-preset-remove-${kind}`, () => { app.op(op, { remove_active: true }); app.invalidate(); }, !now?.own)));
}

/** The white of the picture: shown through, not rendered. */
export function whiteRows(app) {
  const r = app.doc.render;
  const w = { ...PLAIN_WHITE, ...r.whiteBalance };
  const set = (key, v, final = true) => { r.whiteBalance = { ...w, ...r.whiteBalance, [key]: v }; app.changed(t('White Balance', '화이트 밸런스'), final); };
  return [
    toggle({ value: w.use, label: t('White Balance', '화이트 밸런스'), testid: 'prop-white-use', onChange: (v) => set('use', v) }),
    ...(w.use ? [
      presetRow(app, 'white'),
      row(t('Temperature', '색온도'), numField({ value: w.temperature, step: 100, int: true, min: 1800, max: 100000, suffix: ' K', testid: 'prop-white-temperature', onChange: (v, final) => set('temperature', v, final) })),
      row(t('Tint', '색조'), numField({ value: w.tint, step: 1, min: -500, max: 500, testid: 'prop-white-tint', onChange: (v, final) => set('tint', v, final) })),
    ] : []),
  ];
}

/** Two numbers of a margin, as shares of the picture. */
export function safeRows(app, d) {
  if (!d.safeAreas) return [];
  const s = { ...SAFE_DEFAULTS, ...d.safe };
  const set = (key, v, final = true) => { d.safe = { ...s, ...d.safe, [key]: v }; app.changed(t('Safe Areas', '안전 영역'), final); };
  const pair = (key, label) => ['X', 'Y'].map((axis, i) => row(`${label} ${axis}`, numField({ value: s[key][i], step: 0.005, min: 0, max: 0.5, testid: `prop-safe-${key}-${axis}`, onChange: (v, final) => { const next = [...(d.safe?.[key] ?? s[key])]; next[i] = v; set(key, next, final); } })));
  return [
    presetRow(app, 'safe', t('Safe Areas', '안전 영역')), ...pair('title', t('Title', '제목')), ...pair('action', t('Action', '동작')),
    toggle({ value: s.center, label: t('Another Shape in the Middle', '가운데에 다른 비율'), testid: 'prop-safe-center', onChange: (v) => set('center', v) }),
    ...(s.center ? [...pair('titleCenter', t('Middle Title', '가운데 제목')), ...pair('actionCenter', t('Middle Action', '가운데 동작'))] : []),
  ];
}
/** The lines of the safe areas in a frame of 100 by 100. */
export function safePath(data) {
  const s = { ...SAFE_DEFAULTS, ...data.safe };
  const box = ([x, y]) => { const [a, b] = [x * 100, y * 100].map((v) => Math.min(50, Math.round(v * 1000) / 1000)); return `M${a} ${b}H${100 - a}V${100 - b}H${a}z`; };
  return [s.action, s.title, ...(s.center ? [s.actionCenter, s.titleCenter] : [])].map(box).join('');
}
