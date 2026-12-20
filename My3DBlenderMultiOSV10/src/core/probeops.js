// Operators for light probes that need no screen: adding one, and taking baked light away. Baking draws, so it is src/ui/realtime-ops.js.
import { activeObject, addObject, isVisible, selectOnly, selectedObjects } from './doc.js';
import { PROBE_KINDS, defaultLightProbe, freeBakes } from './lightprobes.js';

export const SUBSETS = ['ALL', 'SELECTED', 'ACTIVE'];
/** The volume probes an operator is for. */
export function volumeProbes(doc, subset = 'ALL') {
  const list = subset === 'ACTIVE' ? [activeObject(doc)] : subset === 'SELECTED' ? selectedObjects(doc) : doc.objects.filter((o) => isVisible(doc, o));
  return list.filter((o) => o?.type === 'LIGHT_PROBE' && o.data.kind === 'VOLUME');
}

const NAMES = { SPHERE: 'Sphere Probe', PLANE: 'Plane Probe', VOLUME: 'Volume Probe' };
export const subsetProp = { name: 'subset', en: 'Subset', ko: '대상', type: 'enum', def: 'ALL', options: SUBSETS };

export function registerProbeOps(register) {
  register({
    id: 'object.lightprobe_add', en: 'Light Probe', ko: '라이트 프로브', icon: 'light', category: 'add', poll: (ctx) => ctx.doc.mode === 'OBJECT',
    props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'SPHERE', options: PROBE_KINDS }, { name: 'radius', en: 'Radius', ko: '반지름', type: 'number', def: 1, min: 0.001, step: 0.1 }],
    exec: (ctx, p) => {
      const kind = PROBE_KINDS.includes(p.type) ? p.type : 'SPHERE';
      selectOnly(ctx.doc, addObject(ctx.doc, { type: 'LIGHT_PROBE', name: NAMES[kind], location: [...ctx.doc.cursor], scale: [p.radius, p.radius, p.radius], data: defaultLightProbe(kind) }));
    },
  });
  register({
    id: 'object.lightprobe_cache_free', en: 'Delete Light Cache', ko: '라이트 캐시 지우기', icon: 'delete', poll: (ctx) => volumeProbes(ctx.doc).some((o) => o.data.bake), props: [subsetProp],
    exec: (ctx, p) => (freeBakes(volumeProbes(ctx.doc, p.subset)) ? undefined : 'CANCELLED'),
  });
}
