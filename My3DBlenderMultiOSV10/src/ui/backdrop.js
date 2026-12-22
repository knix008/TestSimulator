// What moves behind the start screen: a 3D scene (start3d.js) or a drawn one (background.js), and the fade from one to the next.
import { ANIMATIONS, AnimatedBackground } from './background.js';
import { h } from './dom.js';
import { SCENES, SceneBackground } from './start3d.js';

export const BACKDROPS = [...SCENES, ...ANIMATIONS];
const FADE = 900;

let first = null;
/** The one shown until another is chosen: a 3D scene, or a drawn one on a PC that has no graphics card to draw it with. */
export function defaultBackdrop() {
  if (first) return first;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const card = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    first = !gl || /swiftshader|llvmpipe|software|basic render/i.test(card) ? 'wirecubes' : 'cubefield';
  } catch { first = 'wirecubes'; }
  return first;
}
export const backdropOf = (settings) => (BACKDROPS.includes(settings.startBg) ? settings.startBg : defaultBackdrop());

/** `host`: the element it lies in, below everything else there. */
export function createBackdrop(host, { colors, speed }) {
  let now = null;
  const drop = (layer) => { if (!layer) return; layer.gone = true; layer.engine.destroy(); layer.canvas.remove(); };
  const layers = new Set();
  const remove = (layer) => { layers.delete(layer); drop(layer); };

  function make(kind, onReady) {
    const canvas = h('canvas', { className: 'start-canvas', dataset: { testid: 'start-canvas', kind } });
    // Behind the cards, over the backgrounds before it.
    host.insertBefore(canvas, host.querySelector('.start-scroll'));
    if (SCENES.includes(kind)) {
      try { return { canvas, engine: new SceneBackground(canvas, { colors, speed, kind, onReady }), waits: true }; } catch (error) {
        // No WebGL here (or no more of it): a drawn background instead.
        console.warn(`start background ${kind}: ${error?.message ?? error}`);
        canvas.remove();
        return make('wirecubes', onReady);
      }
    }
    const engine = new AnimatedBackground(canvas, { colors, speed, kind, vivid: true });
    engine.resize();
    return { canvas, engine, waits: false };
  }

  function show(kind) {
    if (now?.kind === kind) return;
    const before = [...layers];
    for (const old of before) delete old.canvas.dataset.testid;
    // No more than one goes out at a time.
    for (const old of before.slice(0, -1)) remove(old);
    const layer = { kind };
    const come = () => {
      if (layer.gone) return;
      const last = before.at(-1);
      const fade = layer.canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: last ? FADE : 350, easing: 'ease-in-out' });
      layer.canvas.style.opacity = '';
      const done = () => { if (last && layers.has(last)) remove(last); };
      fade.finished.then(done, done);
    };
    Object.assign(layer, make(kind, come));
    layers.add(layer);
    now = layer;
    layer.canvas.style.opacity = '0';
    layer.canvas.__background = layer.engine;
    layer.engine.start();
    if (!layer.waits) come();
  }
  return { show, kind: () => now?.kind ?? null, engine: () => now?.engine ?? null, destroy() { for (const layer of [...layers]) remove(layer); now = null; } };
}
