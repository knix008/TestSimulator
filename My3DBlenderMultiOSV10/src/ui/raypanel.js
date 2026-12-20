// The Object tab's panel for the kinds of rays that meet an object, and the settings of a light for path traced renders.
import { GEOMETRY_TYPES } from '../core/doc.js';
import { RAY_KINDS, meetsRay, setMeetsRay } from '../core/rays.js';
import { h } from './dom.js';
import { t } from './i18n.js';

const NAMES = () => ({ camera: t('Camera', '카메라'), diffuse: t('Diffuse', '디퓨즈'), glossy: t('Glossy', '광택'), transmission: t('Transmission', '투과'), volume: t('Volume Scatter', '볼륨 산란'), shadow: t('Shadow', '그림자') });

/** `ui`: the editor's ways to bind a field. Null for what no ray meets. */
export function rayPanel(obj, { panel, chk }) {
  const lamp = obj.type === 'LIGHT';
  if (!lamp && obj.type !== 'VOLUME' && obj.type !== 'GPENCIL' && !GEOMETRY_TYPES.has(obj.type)) return null;
  const names = NAMES();
  // A lamp throws no shadow: light passes it.
  const kinds = RAY_KINDS.filter((kind) => !lamp || kind !== 'shadow');
  const view = Object.defineProperties({}, Object.fromEntries(kinds.map((kind) => [`ray-${kind}`, { get: () => meetsRay(obj, kind), set: (v) => setMeetsRay(obj, kind, v) }])));
  return panel('ob-rays', t('Ray Visibility', '광선별 보임'), [
    h('div', { className: 'note-line' }, t('For path traced renders.', '경로 추적 렌더에 적용됩니다.')),
    ...kinds.map((kind) => chk(view, `ray-${kind}`, names[kind])),
  ], { closed: !obj.rays, icon: 'eye' });
}
/** How far a light reaches from bounce to bounce, and whether rays that bounce find it too. */
export const lightRayRows = (data, { num, chk }) => {
  const view = Object.defineProperty({}, 'multipleImportance', { get: () => data.multipleImportance !== false, set: (v) => { data.multipleImportance = v; } });
  return [
    num(data, 'maxBounces', t('Max Bounces', '최대 반사'), { int: true, step: 1, min: 0, max: 1024, def: 1024 }),
    chk(view, 'multipleImportance', t('Multiple Importance', '다중 중요도')),
    // A portal gives no light: it shows where the world's light comes in.
    data.kind === 'AREA' ? chk(data, 'portal', t('Portal', '포털')) : null,
  ];
};
