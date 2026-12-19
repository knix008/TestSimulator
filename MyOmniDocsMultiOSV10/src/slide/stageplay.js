// Runs a transition between two drawn slides on a stage (the show and the editor's previews).
import { clearTransition, drawTransition, moveTransition, sortOf } from './transitions.js';
import { nodeImage, imageCanvas } from './picture.js';
import { morphSlides } from './morph.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls `frame(p)` from 0 to 1 over `seconds`; `hold` gets { skip() } while it runs, which jumps to the end. */
export function runFrames(seconds, frame, hold = () => {}) {
  return new Promise((resolve) => {
    const t0 = performance.now(); const ms = Math.max(1, seconds * 1000);
    let over = false;
    const finish = () => { if (over) return; over = true; hold(null); frame(1); resolve(); };
    const tick = () => {
      if (over) return;
      const p = Math.min(1, (performance.now() - t0) / ms);
      if (p >= 1) { finish(); return; }
      frame(p);
      requestAnimationFrame(tick);
    };
    hold({ skip: finish });
    tick();
  });
}

/** From `a` to `b` (drawn .show-slide elements in `stage`) with the transition `tr`; `box`: the slide's size in px. */
export async function transit({ stage, a, b, tr, slideA, slideB, box, hold, alive = () => true }) {
  const seconds = tr.duration ?? 0.7;
  const sort = sortOf(tr);
  const run = (secs, frame) => runFrames(secs, frame, hold);
  if (sort === 'morph') { const m = morphSlides(a, b, slideA, slideB, tr.option); await run(tr.duration ?? 2, m.at); m.done(); return; }
  if (sort === 'draw') {
    // The two slides as pictures; a slide that takes too long to draw fades instead.
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const [w, h] = [Math.round(box.w * ratio), Math.round(box.h * ratio)];
    const both = Promise.all([a, b].map((x) => nodeImage(x.querySelector('.sp-slide'), w, h).then((img) => imageCanvas(img, w, h))));
    b.style.visibility = 'hidden';
    const pictures = await Promise.race([both.catch(() => null), sleep(2500)]);
    b.style.visibility = '';
    if (pictures && alive()) {
      const canvas = document.createElement('canvas');
      canvas.className = 'show-turn';
      canvas.width = w; canvas.height = h;
      stage.append(canvas);
      const g = canvas.getContext('2d');
      await run(seconds, (p) => { if (p < 1) drawTransition(g, pictures[0], pictures[1], p, w, h, tr); });
      canvas.remove();
      return;
    }
  }
  if (!sort) return;
  await run(seconds, (p) => moveTransition(sort === 'draw' ? { type: 'fade' } : tr, p, a, b, box.w, box.h));
  clearTransition(a, b);
}

/** A zoom's slide `b` grows out of its small picture `at` (an element, in points). */
export async function zoomOver(b, at, box, width, { hold } = {}) {
  const k = box.w / width; const s0 = at.w / width;
  b.style.transformOrigin = '0 0';
  await runFrames(0.8, (p) => {
    const q = 1 - (1 - p) ** 3;
    b.style.transform = p < 1 ? `translate(${at.x * k * (1 - q)}px, ${at.y * k * (1 - q)}px) scale(${s0 + (1 - s0) * q})` : '';
  }, hold);
  b.style.transformOrigin = '';
}
