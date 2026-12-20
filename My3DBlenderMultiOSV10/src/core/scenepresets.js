// Named settings of the scene and the camera: those that come with the program, and the user's own, kept between sessions with the preferences
// (ctx.store.scenePresets = { kind: { name: values } }). A value is named by its path from what the kind holds.
import { activeObject, cameraData } from './doc.js';
import { realtimeSettings } from './lightprobes.js';
import { denoiseSettings } from './nodes-denoise.js';
import { bool, given, text } from './opprops.js';
import { PLAIN_WHITE } from './whiteview.js';

const render = (ctx) => ctx.doc.render;
/** The camera of the panel: the active object, else the one the scene is seen through. */
export const presetCamera = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'CAMERA' ? o : ctx.doc.objects.find((x) => x.id === ctx.doc.activeCamera && x.type === 'CAMERA') ?? null; };
const camera = (ctx) => presetCamera(ctx)?.data ?? null;
const size = (width, height, fps) => ({ width, height, percent: 100, fps });
export const SAFE_DEFAULTS = { title: [0.1, 0.1], action: [0.05, 0.05], center: false, titleCenter: [0.175, 0.05], actionCenter: [0.15, 0.05] };
const safe = (title, action, inner) => ({ 'safe.title': title, 'safe.action': action, 'safe.center': Boolean(inner), 'safe.titleCenter': inner?.[0] ?? [0.175, 0.05], 'safe.actionCenter': inner?.[1] ?? [0.15, 0.05] });
const film = (sensor, sensorHeight) => ({ sensor, sensorHeight, fit: 'AUTO' });

/** kind → the operator that keeps one, what it is called, where its values are, which, and the ready ones { name: [Korean, values] }. */
export const SCENE_PRESETS = {
  render: {
    op: 'render.preset_add', en: 'Render Preset', ko: '렌더 프리셋', of: render, keys: ['width', 'height', 'percent', 'fps'], on: { fps: (ctx) => ctx.doc },
    ready: { 'HD 720p': ['HD 720p', size(1280, 720, 24)], 'Full HD 1080p': ['Full HD 1080p', size(1920, 1080, 24)], 'Full HD 1080p, 60 fps': ['Full HD 1080p, 60 fps', size(1920, 1080, 60)], '2K Cinema': ['2K 시네마', size(2048, 1080, 24)], '4K UHD': ['4K UHD', size(3840, 2160, 24)], '4K Cinema': ['4K 시네마', size(4096, 2160, 24)], 'Square 1080': ['정사각형 1080', size(1080, 1080, 30)], 'Upright 1080 × 1920': ['세로 1080 × 1920', size(1080, 1920, 30)] },
  },
  sampling: {
    op: 'render.cycles_sampling_preset_add', en: 'Sampling Preset', ko: '샘플링 프리셋', of: render,
    keys: ['samples', 'denoise', 'denoising.method', 'denoising.passes', 'denoising.prefilter', 'denoising.quality'],
    ready: { Draft: ['초벌', { samples: 16, denoise: true, 'denoising.quality': 'FAST', 'denoising.prefilter': 'FAST' }], Preview: ['미리 보기', { samples: 64, denoise: true, 'denoising.quality': 'BALANCED', 'denoising.prefilter': 'ACCURATE' }], Final: ['최종', { samples: 1024, denoise: true, 'denoising.quality': 'HIGH', 'denoising.prefilter': 'ACCURATE' }], 'Final without Denoising': ['최종, 디노이즈 없이', { samples: 4096, denoise: false }] },
  },
  viewSampling: {
    op: 'render.cycles_viewport_sampling_preset_add', en: 'Viewport Sampling Preset', ko: '뷰포트 샘플링 프리셋', of: render,
    keys: ['viewSamples', 'viewPixels', 'denoising.viewport.enabled', 'denoising.viewport.method', 'denoising.viewport.passes', 'denoising.viewport.prefilter', 'denoising.viewport.quality', 'denoising.viewport.startSample'],
    ready: { Quick: ['빠르게', { viewSamples: 16, viewPixels: 4, 'denoising.viewport.enabled': true }], Balanced: ['균형', { viewSamples: 64, viewPixels: 2, 'denoising.viewport.enabled': true }], Fine: ['곱게', { viewSamples: 512, viewPixels: 1, 'denoising.viewport.enabled': true }] },
  },
  integrator: {
    op: 'render.cycles_integrator_preset_add', en: 'Integrator Preset', ko: '적분기 프리셋', of: render, keys: ['bounces'],
    ready: { 'Direct Light': ['직접광', { bounces: 1 }], 'A Few Bounces': ['몇 번 반사', { bounces: 4 }], 'Full Light': ['빛 전부', { bounces: 32 }] },
  },
  performance: {
    op: 'render.cycles_performance_preset_add', en: 'Performance Preset', ko: '성능 프리셋', of: render, keys: ['threads', 'compositorDevice', 'denoising.device'],
    ready: { Default: ['기본', { threads: 0, compositorDevice: 'CPU', 'denoising.device': 'CPU' }], 'Graphics Card': ['그래픽 카드 사용', { threads: 0, compositorDevice: 'GPU', 'denoising.device': 'GPU' }], 'Leave Room for Other Work': ['다른 작업을 위해 여유 두기', { threads: 2, compositorDevice: 'CPU', 'denoising.device': 'CPU' }] },
  },
  raytracing: {
    op: 'render.eevee_raytracing_preset_add', en: 'Ray Tracing Preset', ko: '광선 추적 프리셋', of: render,
    keys: ['reflections', 'maxRoughness', 'thickness', 'edgeFade', 'steps', 'ambientOcclusion', 'aoDistance', 'aoStrength', 'aoDirections', 'contactShadows', 'contactDistance', 'contactThickness'].map((k) => `realtime.${k}`),
    ready: {
      Off: ['끄기', { 'realtime.reflections': false, 'realtime.ambientOcclusion': false, 'realtime.contactShadows': false }],
      Quick: ['빠르게', { 'realtime.reflections': true, 'realtime.maxRoughness': 0.25, 'realtime.steps': 32, 'realtime.ambientOcclusion': true, 'realtime.aoDirections': 2, 'realtime.contactShadows': false }],
      Fine: ['곱게', { 'realtime.reflections': true, 'realtime.maxRoughness': 0.75, 'realtime.steps': 256, 'realtime.ambientOcclusion': true, 'realtime.aoDirections': 8, 'realtime.contactShadows': true }],
    },
  },
  white: {
    op: 'render.color_management_white_balance_preset_add', en: 'White Balance Preset', ko: '화이트 밸런스 프리셋', of: render, keys: ['whiteBalance.temperature', 'whiteBalance.tint'], sets: { 'whiteBalance.use': true },
    ready: Object.fromEntries([['Candle', '촛불', 1900], ['Light Bulb', '전구', 2850], ['Halogen', '할로겐', 3200], ['Fluorescent', '형광등', 4200], ['Flash', '플래시', 5500], ['Daylight', '주광', 6500], ['Cloudy', '흐린 날', 7500], ['Shade', '그늘', 9000]].map(([en, ko, k]) => [en, [ko, { 'whiteBalance.temperature': k, 'whiteBalance.tint': 10 }]])),
  },
  camera: {
    op: 'camera.preset_add', en: 'Camera Preset', ko: '카메라 프리셋', of: camera, keys: ['sensor', 'sensorHeight', 'fit'],
    ready: { 'Full Frame, 36 × 24': ['풀 프레임, 36 × 24', film(36, 24)], 'Medium Format, 43.8 × 32.9': ['중형, 43.8 × 32.9', film(43.8, 32.9)], 'APS-C, 23.6 × 15.7': ['APS-C, 23.6 × 15.7', film(23.6, 15.7)], 'Four Thirds, 17.3 × 13': ['포서드, 17.3 × 13', film(17.3, 13)], 'One Inch, 13.2 × 8.8': ['1인치, 13.2 × 8.8', film(13.2, 8.8)], 'Phone, 6.4 × 4.8': ['휴대 전화, 6.4 × 4.8', film(6.4, 4.8)], 'Film 35 mm, 24.9 × 18.7': ['35 mm 영화, 24.9 × 18.7', film(24.9, 18.7)], 'Film 16 mm, 10.3 × 7.5': ['16 mm 영화, 10.3 × 7.5', film(10.3, 7.5)] },
  },
  safe: {
    op: 'camera.safe_areas_preset_add', en: 'Safe Areas Preset', ko: '안전 영역 프리셋', of: camera, keys: ['safe.title', 'safe.action', 'safe.center', 'safe.titleCenter', 'safe.actionCenter'], sets: { safeAreas: true },
    ready: { 'Five and Ten Percent': ['5 %와 10 %', safe([0.1, 0.1], [0.05, 0.05])], '16:9': ['16:9', safe([0.1, 0.05], [0.035, 0.035])], '14:9 in 16:9': ['16:9 안의 14:9', safe([0.1, 0.05], [0.035, 0.035], [[0.15, 0.05], [0.0925, 0.035]])], '4:3 in 16:9': ['16:9 안의 4:3', safe([0.1, 0.05], [0.035, 0.035], [[0.2, 0.05], [0.15, 0.035]])] },
  },
};

const get = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
const set = (o, path, v) => { const keys = path.split('.'); const last = keys.pop(); let at = o; for (const k of keys) at = at[k] ??= {}; at[last] = structuredClone(v); };
/** What a value is while the document says nothing about it. */
const plain = (ctx, kind, path) => {
  const r = ctx.doc.render;
  const own = SCENE_PRESETS[kind].plain;
  if (own) return own(ctx, path);
  if (path.startsWith('denoising.')) return get({ denoising: denoiseSettings(r) }, path);
  if (path.startsWith('realtime.')) return get({ realtime: realtimeSettings(ctx.doc) }, path);
  if (path.startsWith('whiteBalance.')) return get({ whiteBalance: PLAIN_WHITE }, path);
  if (path.startsWith('safe.')) return get({ safe: SAFE_DEFAULTS }, path);
  if (kind === 'camera') return cameraData(ctx.doc, presetCamera(ctx))[path];
  return { viewSamples: 64, viewPixels: 2, threads: 0, compositorDevice: 'CPU', denoise: false, bounces: 4, samples: 32 }[path];
};
const holder = (ctx, spec, path) => spec.on?.[path]?.(ctx) ?? spec.of(ctx);
const valueOf = (ctx, kind, path) => get(holder(ctx, SCENE_PRESETS[kind], path), path) ?? plain(ctx, kind, path);
export const ownPresets = (ctx, kind) => ctx.store?.scenePresets?.[kind] ?? {};
/** [{ name, en, ko, values, own }] */
export const presetList = (ctx, kind) => [
  ...Object.entries(SCENE_PRESETS[kind].ready).map(([name, [ko, values]]) => ({ name, en: name, ko, values, own: false })).filter((p) => !(p.name in ownPresets(ctx, kind))),
  ...Object.entries(ownPresets(ctx, kind)).sort(([a], [b]) => a.localeCompare(b)).map(([name, values]) => ({ name, en: name, ko: name, values, own: true }))];
const same = (a, b) => (Array.isArray(a) ? a.every((x, i) => same(x, b?.[i])) : typeof a === 'number' ? Math.abs(a - b) < 1e-6 : a === b);
/** The preset the settings are just now, the user's own first; null when there is none. */
export const presetOfNow = (ctx, kind) => [...presetList(ctx, kind)].reverse().find((p) => Object.entries(p.values).every(([k, v]) => same(v, valueOf(ctx, kind, k)))) ?? null;

export function registerScenePresetOps(register) {
  const kinds = Object.keys(SCENE_PRESETS);
  for (const kind of kinds) {
    const spec = SCENE_PRESETS[kind];
    register({
      id: spec.op, en: `Add ${spec.en}`, ko: `${spec.ko} 추가`, icon: 'preset', undo: false, poll: (ctx) => Boolean(spec.of(ctx)),
      props: [text('name', 'Name', '이름'), given('remove_name', false), given('remove_active', false), ...(kind === 'camera' ? [bool('use_focal_length', 'Include Focal Length', '초점 거리 포함', false)] : [])],
      exec: (ctx, p) => {
        const all = ((ctx.store ??= {}).scenePresets ??= {});
        const own = (all[kind] ??= {});
        if (p.remove_active || p.remove_name) {
          const name = p.remove_name && p.name ? p.name : presetOfNow(ctx, kind)?.name;
          if (!(name in own)) return 'CANCELLED';
          delete own[name];
        } else {
          const name = p.name.trim();
          if (!name) return 'CANCELLED';
          own[name] = Object.fromEntries([...spec.keys, ...(p.use_focal_length ? ['lens'] : [])].map((k) => [k, structuredClone(valueOf(ctx, kind, k))]));
        }
        ctx.saveStore?.();
        return undefined;
      },
    });
  }
  register({
    id: 'render.preset_apply', en: 'Use a Preset', ko: '프리셋 사용', icon: 'preset', poll: (ctx) => Boolean(ctx.doc),
    props: [given('kind', 'render'), given('name')],
    exec: (ctx, p) => {
      const spec = SCENE_PRESETS[p.kind];
      const found = spec && presetList(ctx, p.kind).find((x) => x.name === p.name);
      if (!found || !spec?.of(ctx)) return 'CANCELLED';
      spec.make?.(ctx);
      if (Object.keys(found.values).some((k) => k.startsWith('denoising.'))) ctx.doc.render.denoising = denoiseSettings(ctx.doc.render);
      for (const [k, v] of Object.entries({ ...found.values, ...spec.sets })) set(holder(ctx, spec, k), k, v);
      return undefined;
    },
  });
}
