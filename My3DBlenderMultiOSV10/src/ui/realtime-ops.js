// Baking volume light probes: on a renderer of its own, so that no view waits for it, with a bar that shows how far it is and stops it.
import * as THREE from 'three';
import { packBake } from '../core/lightprobes.js';
import { register } from '../core/ops.js';
import { subsetProp, volumeProbes } from '../core/probeops.js';
import { progressDialog, showError } from './dialogs.js';
import { t } from './i18n.js';
import { RealtimeRenderer } from './realtime.js';
import { decodeImages } from './render.js';
import { SceneSync } from './sync.js';

/** Bakes and stores the light of these probes; false when it was stopped. */
export async function bakeProbes(doc, probes, images, { onProgress, isCancelled } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), alpha: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.debug.checkShaderErrors = false;
  const sync = new SceneSync();
  sync.realtime = new RealtimeRenderer(renderer);
  try {
    sync.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
    sync.syncLights(doc, true);
    const made = await sync.realtime.bake(doc, sync, probes, images, { onProgress, isCancelled });
    if (!made) return false;
    for (const o of probes) o.data.bake = packBake(made.get(o.id));
    return true;
  } finally {
    sync.realtime.dispose();
    sync.dispose();
    renderer.dispose();
    renderer.forceContextLoss?.();
  }
}

export function registerRealtimeOps(app) {
  let running = false;
  app.isBakingProbes = () => running;
  register({
    id: 'object.lightprobe_cache_bake', en: 'Bake Light Cache', ko: '라이트 캐시 베이크', icon: 'render', undo: false, poll: () => !running && volumeProbes(app.doc).length > 0, props: [subsetProp],
    exec: (_, p) => {
      const doc = app.doc;
      const probes = volumeProbes(doc, p.subset);
      if (!probes.length) return 'CANCELLED';
      running = true;
      (async () => {
        let cancelled = false;
        const dialog = progressDialog(t('Baking light', '빛 베이크'), () => { cancelled = true; });
        try {
          app.images = await decodeImages(doc, app.images);
          const done = await bakeProbes(doc, probes, app.images, { onProgress: (f) => dialog.set(f, `${Math.round(f * 100)} %`), isCancelled: () => cancelled || app.doc !== doc });
          if (done) { app.commit(t('Bake Light Cache', '라이트 캐시 베이크')); app.status(t(`Baked ${probes.length} volume probes`, `볼륨 프로브 ${probes.length}개 베이크 완료`)); }
        } catch (error) {
          showError(t('The bake failed', '베이크에 실패했습니다'), error?.message ?? error);
        } finally {
          running = false;
          dialog.close();
        }
      })();
      return undefined;
    },
  });
}
