// What the sequence gives to files: its frames at the full size, its sound and its subtitles. It needs no open editor, so that F12 can use it too.
import { sequenceEnd } from '../core/sequencer.js';
import { toLight } from '../core/stripmods.js';
import { sequenceOf } from '../core/stripops.js';
import { subtitlesOf, subtitleText } from '../core/stripfiles.js';
import { createStripFrames } from './stripframes.js';
import { sequenceAudio } from './sound.js';
import { createVideoWriter } from './video.js';
import { progressDialog, showError } from './dialogs.js';
import { t } from './i18n.js';

export function createStripOutput(app) {
  const frames = createStripFrames(app);
  const root = () => sequenceOf(app.doc);
  const fps = () => app.doc.fps || 24;
  const fullSize = () => { const r = app.doc.render; return [r.width, r.height].map((x) => Math.max(16, Math.round((x * (r.percent ?? 100)) / 100))); };
  /** Whether a render goes through the sequence: when it is asked for and there is a picture in it. */
  const inUse = () => Boolean(app.doc.render.useSequencer && app.doc.sequence?.strips?.some((s) => s.type !== 'SOUND' && !s.mute));
  /** The frames meant: those the strips cover, the scene's, or the preview range. */
  const span = (range = 'STRIPS') => {
    const { strips, previewRange } = root();
    if (range === 'SCENE') return [app.doc.frameStart, app.doc.frameEnd];
    if (range === 'PREVIEW' && previewRange) return previewRange;
    const end = sequenceEnd(root());
    return [strips.reduce((m, s) => Math.min(m, s.start), end), end];
  };
  const picture = async (frame) => {
    const [width, height] = fullSize();
    return { width, height, display: await frames.full(root(), frame, width, height, { full: [width, height], final: true, clear: Boolean(app.doc.render.filmTransparent) }) };
  };
  /** Every frame with everything in it, one after the other, to `onFrame(frame, result)`. False when it was stopped. */
  const each = async ({ range = 'STRIPS', step = 1, onFrame, onProgress = () => {}, isCancelled = () => false }) => {
    const [start, end] = span(range);
    for (let f = start; f <= end; f += step) {
      if (isCancelled()) return false;
      await onFrame(f, await picture(f));
      onProgress((f - start + 1) / (end - start + 1), f);
      await new Promise((r) => { setTimeout(r); });
    }
    return true;
  };
  const withLight = (r) => ({ ...r, linear: Float32Array.from(r.display, (v, i) => (i % 4 === 3 ? v / 255 : toLight(v / 255))) });
  const result = async (f) => withLight(await picture(f));
  const toCanvas = ({ width, height, display }) => { const c = Object.assign(document.createElement('canvas'), { width, height }); c.getContext('2d').putImageData(new ImageData(display, width, height), 0, 0); return c; };
  return {
    frames, fullSize, inUse, span, picture, each, toCanvas,
    sound: (range = 'STRIPS', options = {}) => sequenceAudio(app.doc, ...span(range), options),
    subtitles: (range = 'STRIPS') => subtitleText(subtitlesOf(root(), ...span(range)), fps()),
    /** The whole sequence as a video file with its sound. Null when it was stopped. */
    async video({ range = 'STRIPS', onProgress = () => {}, isCancelled = () => false } = {}) {
      const [width, height] = fullSize();
      const writer = await createVideoWriter({ width, height, fps: fps(), format: app.doc.render.movieFormat === 'AVI' ? 'AVI' : 'MP4' });
      const done = await each({ range, isCancelled, onFrame: (f, r) => writer.add(toCanvas(r)), onProgress: (k, f) => onProgress(k, t(`Frame ${f}`, `프레임 ${f}`)) });
      if (!done) return null;
      onProgress(1, t('Writing the video file', '영상 파일 쓰는 중'));
      return writer.finish(await sequenceAudio(app.doc, ...span(range)));
    },
    /** The frame at the playhead as the render result. */
    async render() {
      const started = performance.now();
      const dialog = progressDialog(t('Rendering', '렌더링'));
      try {
        app.renderResult = await result(app.doc.frame);
        app.lastRenderSeconds = (performance.now() - started) / 1000;
        app.status(t(`Render finished in ${app.lastRenderSeconds.toFixed(1)} s`, `렌더 완료: ${app.lastRenderSeconds.toFixed(1)}초`));
        app.log(`render.render: ${app.renderResult.width}x${app.renderResult.height}, sequencer, ${app.lastRenderSeconds.toFixed(1)} s`, 'report');
      } catch (error) { showError(t('The render failed', '렌더에 실패했습니다'), error?.message ?? error); } finally { dialog.close(); app.invalidate(); }
    },
    /** Takes the place of renderSequence (render.js) when the sequence is in use. */
    animation: (doc, images, { onFrame, onProgress, isCancelled }) => each({ range: 'SCENE', step: Math.max(1, doc.frameStep ?? 1), onFrame: async (f, r) => onFrame(f, withLight(r)), onProgress, isCancelled }),
  };
}
