// What the compositor's footage nodes are set by: which clip, mask, track or plane, and their numbers.
import { clipById } from '../../core/clipops.js';
import { trackingObject } from '../../core/trackobjects.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { numField, select } from '../widgets.js';

/** The rows of a footage node; none for other nodes. A choice left open takes the first there is. */
export function clipNodeProps(app, node) {
  const { doc } = app;
  const v = node.values;
  const line = (control, label) => h('div', { className: 'node-row' }, label ? h('span', { className: 'sock-name with-field' }, label) : null, control);
  const pick = (key, list, first) => line(select({ value: v[key] ?? '', options: [['', first], ...list], testid: `node-${node.type}-${key}`, onChange: (x) => { v[key] = x; app.changed('Node Option', true); } }));
  const num = (key, label, options) => line(numField({ value: v[key] ?? options.def, ...options, testid: `node-${node.type}-${key}`, onChange: (x, final) => { v[key] = x; app.changed('Node Value', final); } }), label);
  const out = [];
  if (node.type === 'CMP_IMAGE') return out;
  if ('clip' in v) out.push(pick('clip', (doc.clips ?? []).filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name]), t('(first clip)', '(첫 클립)')));
  const clip = (doc.clips ?? []).find((c) => c.id === v.clip) ?? clipById({ clips: doc.clips });
  if ('mask' in v && /^CMP_MASK(_V1)?$/.test(node.type)) out.push(pick('mask', (doc.masks ?? []).map((m) => [m.id, m.name]), t('(first mask)', '(첫 마스크)')));
  const object = 'object' in v ? (clip && trackingObject(clip, v.object)?.view) : clip;
  if ('object' in v && clip?.objects?.length) out.push(pick('object', clip.objects.map((o) => [o.id, o.name]), t('Camera', '카메라')));
  if ('track' in v) out.push(pick('track', (object?.tracks ?? []).map((x) => [x.id, x.name]), t('(first track)', '(첫 트랙)')));
  if ('plane' in v) out.push(pick('plane', (object?.planes ?? []).map((x) => [x.id, x.name]), t('(first plane)', '(첫 평면)')));
  if ('frameRelative' in v && /FRAME/.test(v.position)) out.push(num('frameRelative', t('Frame', '프레임'), { int: true, step: 1, def: 1 }));
  if ('samples' in v && 'shutter' in v) {
    out.push(num('samples', t('Blur steps', '블러 단계'), { int: true, min: 1, max: 64, step: 1, def: 1 }));
    if (v.samples > 1) out.push(num('shutter', t('Shutter', '셔터'), { min: 0, max: 1, step: 0.05, def: 0.5 }));
  }
  return out;
}
