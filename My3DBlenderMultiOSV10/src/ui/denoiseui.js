// The denoiser's panel in the render settings, for the render and for the path-traced view.
import { PREFILTERS, QUALITIES } from '../core/denoise.js';
import { denoiseSettings } from '../core/nodes-denoise.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { noteLine } from './widgets.js';

const METHODS = () => [['NEURAL', t('Neural Network', '신경망')], ['SMOOTH', t('Edge-Preserving Smoothing', '경계 보존 스무딩')]];
const PASSES = () => [['NONE', t('None', '없음')], ['ALBEDO', t('Albedo', '알베도')], ['ALBEDO_NORMAL', t('Albedo and Normal', '알베도와 노멀')]];
const PREFILTER_NAMES = () => PREFILTERS.map((p) => [p, { NONE: t('None', '없음'), FAST: t('Fast', '빠르게'), ACCURATE: t('Accurate', '정확하게') }[p]]);
const QUALITY_NAMES = () => QUALITIES.map((q) => [q, { HIGH: t('High', '높음'), BALANCED: t('Balanced', '균형'), FAST: t('Fast', '빠르게') }[q]]);

/** `tools`: the Properties editor's bound controls. */
export function denoisePanel(app, { sel, chk, num, panel }) {
  const r = app.doc.render;
  // A file from before these settings existed shows what it does: the old smoothing.
  if (!r.denoising) r.denoising = denoiseSettings(r);
  const d = Object.assign(r.denoising, denoiseSettings(r));
  const v = d.viewport;
  const rows = (s) => [
    sel(s, 'method', METHODS(), t('Denoiser', '디노이저')),
    ...(s.method === 'NEURAL' ? [
      sel(s, 'passes', PASSES(), t('Input Passes', '입력 패스')),
      s.passes === 'NONE' ? null : sel(s, 'prefilter', PREFILTER_NAMES(), t('Prefilter', '사전 필터')),
      sel(s, 'quality', QUALITY_NAMES(), t('Quality', '품질')),
    ] : []),
  ].filter(Boolean);
  return panel('r-denoise', t('Denoising', '디노이즈'), [
    ...(r.denoise ? rows(d) : [noteLine(t('Denoise is off for the render.', '렌더의 디노이즈가 꺼져 있습니다.'))]),
    ...(d.method === 'NEURAL' || v.method === 'NEURAL' ? [sel(d, 'device', [['CPU', 'CPU'], ['GPU', 'GPU']], t('Run On', '실행 장치'))] : []),
    h('div', { className: 'sub-panel', dataset: { testid: 'denoise-view' } },
      h('div', { className: 'sub-head' }, h('span', { className: 'name' }, t('Path-Traced View', '경로 추적 보기'))),
      chk(v, 'enabled', t('Denoise', '디노이즈')),
      ...(v.enabled ? [...rows(v), num(v, 'startSample', t('Start Sample', '시작 샘플'), { int: true, min: 1, max: 4096, step: 1 })] : [])),
  ], { icon: 'render' });
}
