// Pictures of the 3D view itself at the size of the render, one or the whole animation; the frames rendered last, played back; the render shown in an
// area and put away again; and layered render files joined and cleaned.
import { getMaterial, getObject, setFrame } from '../core/doc.js';
import { denoiseRender, mergeRenders } from '../core/exrjoin.js';
import { denoiseSettings } from '../core/nodes-denoise.js';
import { register } from '../core/ops.js';
import { bool, given } from '../core/opprops.js';
import { toLight } from '../core/stripmods.js';
import { activeKeyFrames } from '../core/windowops.js';
import { keyFrames } from '../core/anim.js';
import { toScene } from '../core/animchannels.js';
import { isRunning } from '../core/imageops.js';
import { denoise } from '../platform/denoiser.js';
import { saveBlobFile } from '../platform/native.js';
import { loadVolumeFrames } from '../platform/volumes.js';
import { openDialog, progressDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { pickFiles } from './imagefiles.js';
import { t } from './i18n.js';
import { decodeImages, resultToCanvas, resultToPng } from './render.js';
import { createVideoWriter } from './video.js';
import { button, toggle } from './widgets.js';

const MOST = 1.5e9; // bytes of frames kept for playing
const baseName = (app) => (app.projectName ?? 'untitled').replace(/\.[^.]+$/, '');
const wait = () => new Promise((r) => { setTimeout(r); });

/** Frames with keys on the selected objects. */
function keyedFrames(doc) {
  const targets = doc.selected.map((id) => getObject(doc, id)).filter(Boolean).flatMap((o) => [o, o.data, ...(o.materials ?? []).map((id) => getMaterial(doc, id))]).filter(Boolean);
  const all = new Set(targets.flatMap((x) => [...keyFrames(x)].map((f) => Math.round(toScene(x, f)))));
  for (const f of doc.selected.includes(doc.activeId) ? activeKeyFrames({ ...doc, anim: null, drivers: null }) : []) all.add(f);
  return all;
}

export function registerViewPlay(app) {
  // ─────────────── the frames that were rendered last
  let kept = null;
  app.keepFrames = () => { kept = { fps: app.doc.fps || 24, frames: [], bytes: 0 }; };
  app.keepFrame = async (frame, result) => {
    if (!kept || kept.bytes > MOST) return;
    const canvas = await resultToCanvas(result);
    const blob = await new Promise((r) => { canvas.toBlob(r, 'image/webp', 0.95); });
    kept.frames.push({ frame, blob });
    kept.bytes += blob.size;
  };
  app.renderedFrames = () => kept;

  // ─────────────── the view as a picture
  const viewOf = () => { const a = app.screens?.active; return (a && app.screens.holderOf(a)?.type === 'view3d' ? app.screens.holderOf(a).instance : app.editorsOf('view3d')[0]) ?? null; };
  const outputSize = () => { const r = app.doc.render; const k = (r.percent ?? 100) / 100; return [r.width, r.height].map((x) => Math.max(1, Math.round(x * k))); };
  const shoot = async (p) => {
    const [width, height] = outputSize();
    if (p.sequencer) { const { display } = await app.sequenceOutput.picture(app.doc.frame); return { width, height, display }; }
    return { width, height, display: await viewOf().api.shoot(width, height, { scene: !p.view_context }) };
  };
  const asResult = (r) => ({ ...r, view: true, linear: { width: r.width, height: r.height, data: Float32Array.from(r.display, (v, i) => (i % 4 === 3 ? v / 255 : toLight(v / 255))) } });
  /** The picture rendered last in a window of its own, unless an image editor shows it already. */
  let pictured = null;
  app.showRender = async () => {
    const result = app.renderResult;
    if (!result || [...(app.screens?.mounted ?? [])].some((m) => m.type === 'image' && (m.area.state?.source ?? 'RENDER') === 'RENDER')) return false;
    const canvas = await resultToCanvas(result);
    canvas.dataset.testid = 'render-picture';
    Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', objectFit: 'contain' });
    const size = h('span', { className: 'dim', dataset: { testid: 'render-size' }, style: { marginRight: 'auto', fontVariantNumeric: 'tabular-nums' } }, `${result.width} × ${result.height}`);
    if (pictured) { pictured.place.replaceChildren(canvas); pictured.size.textContent = size.textContent; return true; }
    const place = h('div', { style: { flex: '1', minHeight: '0', background: '#000', borderRadius: '4px', overflow: 'hidden' } }, canvas);
    const mine = pictured = { place, size };
    const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', height: '100%', minHeight: '0' } }, place,
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flex: '0 0 auto' } }, size,
        button(t('Show in the Image Editor', '이미지 편집기에서 보기'), () => { mine.dialog?.close(); app.op('render.view_show'); }, { icon: 'image', testid: 'render-to-editor' }),
        button(t('Save', '저장'), () => app.op('render.save_image'), { icon: 'save', testid: 'render-save' })));
    const share = Math.min(1, 900 / result.width, 600 / result.height);
    mine.dialog = await openDialog({ id: 'render-window', title: t('Render Result', '렌더 결과'), icon: 'render-window', width: Math.max(420, Math.round(result.width * share) + 32), height: Math.max(320, Math.round(result.height * share) + 110), resizable: true, modal: false, body, onClose: () => { if (pictured === mine) pictured = null; } });
    return true;
  };
  let busy = false;
  const still = async (p) => {
    const result = asResult(await shoot(p));
    app.renderResult = result;
    app.invalidate();
    app.status(t(`Viewport render: ${result.width} × ${result.height}`, `뷰포트 렌더: ${result.width} × ${result.height}`));
    await app.showRender();
    if (p.write_still) await saveBlobFile(`${baseName(app)}_view.png`, await resultToPng(result), [{ name: 'PNG', extensions: ['png'] }]);
    return result;
  };
  const animation = async (p) => {
    const doc = app.doc;
    const was = doc.frame;
    const only = p.render_keyed_only ? keyedFrames(doc) : null;
    const frames = [];
    for (let f = doc.frameStart; f <= doc.frameEnd; f += Math.max(1, doc.frameStep ?? 1)) if (!only || only.has(f)) frames.push(f);
    if (!frames.length) { app.status(t('There is no frame to render', '렌더할 프레임이 없습니다'), true); return; }
    let cancelled = false;
    const dialog = progressDialog(t('Rendering the view', '화면 렌더링'), () => { cancelled = true; });
    const format = doc.render.movieFormat ?? 'PNG';
    app.keepFrames();
    try {
      const [width, height] = outputSize();
      const writer = format === 'PNG' ? null : await createVideoWriter({ width: Math.max(2, width), height: Math.max(2, height), fps: doc.fps || 24, format });
      for (const [i, frame] of frames.entries()) {
        if (cancelled) break;
        setFrame(doc, frame);
        await loadVolumeFrames(doc);
        if (doc.images.some(isRunning)) app.images = await decodeImages(doc, app.images);
        const result = asResult(await shoot(p));
        app.renderResult = result;
        await app.keepFrame(frame, result);
        if (writer) await writer.add(await resultToCanvas(result)); else await saveBlobFile(`${baseName(app)}_view_${String(frame).padStart(4, '0')}.png`, await resultToPng(result), [{ name: 'PNG', extensions: ['png'] }]);
        dialog.set((i + 1) / frames.length, t(`Frame ${frame}`, `프레임 ${frame}`));
        await wait();
      }
      if (writer && !cancelled) {
        const video = await writer.finish(null);
        await saveBlobFile(`${baseName(app)}_view.${video.extension}`, video.blob, [{ name: video.extension.toUpperCase(), extensions: [video.extension] }]);
      }
      app.status(cancelled ? t('Render cancelled', '렌더 취소됨') : t(`Rendered ${frames.length} frames of the view`, `화면을 ${frames.length}프레임 렌더했습니다`));
    } finally {
      setFrame(doc, was);
      app.touch?.();
      dialog.close();
      app.invalidate();
    }
  };
  register({
    id: 'render.opengl', en: 'Viewport Render', ko: '뷰포트 렌더', icon: 'view-render', undo: false, poll: () => Boolean(viewOf()),
    props: [bool('animation', 'Animation', '애니메이션'), bool('render_keyed_only', 'Keyframes Only', '키프레임만'), bool('sequencer', 'Sequencer', '시퀀서'), bool('write_still', 'Save the Picture', '그림 저장'), bool('view_context', 'As the View Is', '보이는 그대로', true)],
    exec: (_, p) => {
      if (busy) return 'CANCELLED';
      if (p.sequencer && !app.doc.sequence?.strips?.length) return 'CANCELLED';
      busy = true;
      app.viewRendering = (p.animation ? animation(p) : still(p)).catch((error) => showError(t('The render failed', '렌더에 실패했습니다'), error?.message ?? error)).finally(() => { busy = false; });
      return undefined;
    },
  });

  // ─────────────── playing
  const play = async () => {
    const { frames, fps } = kept;
    const canvas = h('canvas', { className: 'play-canvas', dataset: { testid: 'play-canvas' }, style: { display: 'block', width: '100%', height: '100%', objectFit: 'contain', background: '#000', borderRadius: '4px' } });
    const paint = canvas.getContext('2d');
    const at = { index: 0, playing: true, loop: true, since: performance.now(), from: 0 };
    const pictures = new Map(); // a few frames around the one shown
    const picture = (i) => { if (!pictures.has(i)) { pictures.set(i, createImageBitmap(frames[i].blob)); if (pictures.size > 48) { const [old] = pictures.keys(); pictures.get(old).then((b) => b.close()); pictures.delete(old); } } return pictures.get(i); };
    const label = h('span', { className: 'play-frame', dataset: { testid: 'play-frame' }, style: { minWidth: '92px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' } });
    const slider = h('input', { type: 'range', min: 0, max: frames.length - 1, value: 0, style: { flex: '1', minWidth: '80px' }, dataset: { testid: 'play-slider' }, onInput: () => { run(false); go(Number(slider.value)); } });
    const playing = h('span', { style: { display: 'contents' } });
    let shown = -1;
    const go = async (i) => {
      at.index = Math.max(0, Math.min(frames.length - 1, i));
      const mine = at.index;
      const bitmap = await picture(mine);
      if (mine !== at.index) return;
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height; }
      paint.clearRect(0, 0, canvas.width, canvas.height);
      paint.drawImage(bitmap, 0, 0);
      shown = mine;
      slider.value = String(mine);
      label.textContent = `${frames[mine].frame}  (${mine + 1} / ${frames.length})`;
      if (at.playing) picture((mine + 1) % frames.length);
    };
    const run = (on) => {
      if (on && at.index === frames.length - 1 && !at.loop) at.index = 0;
      Object.assign(at, { playing: on, since: performance.now(), from: at.index });
      playing.replaceChildren(button('', () => run(!at.playing), { icon: on ? 'pause' : 'play', title: on ? t('Pause', '일시 정지') : t('Play', '재생'), testid: 'play-toggle' }));
    };
    const step = (by) => { run(false); go(at.index + by); };
    const loop = h('span', { style: { display: 'contents' } }, toggle({ value: true, label: t('Repeat', '반복'), testid: 'play-loop', onChange: (v) => { at.loop = v; run(at.playing); } }));
    const controls = h('div', { className: 'play-controls', style: { display: 'flex', alignItems: 'center', gap: '6px', flex: '0 0 auto' } },
      button('', () => step(-frames.length), { icon: 'first', title: t('First Frame', '첫 프레임'), testid: 'play-first' }), button('', () => step(-1), { icon: 'prev', title: t('Previous Frame', '이전 프레임'), testid: 'play-prev' }), playing,
      button('', () => step(1), { icon: 'next', title: t('Next Frame', '다음 프레임'), testid: 'play-next' }), button('', () => step(frames.length), { icon: 'last', title: t('Last Frame', '마지막 프레임'), testid: 'play-last' }), slider, label, loop);
    run(true);
    let open = true;
    const onKey = (e) => {
      const keys = { ' ': () => run(!at.playing), ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => step(-frames.length), End: () => step(frames.length) };
      if (!keys[e.key] || e.target.closest?.('input')) return;
      e.preventDefault(); e.stopPropagation(); keys[e.key]();
    };
    const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', height: '100%', minHeight: '0' } }, h('div', { style: { flex: '1', minHeight: '0' } }, canvas), controls);
    await go(0);
    const dialog = await openDialog({ id: 'play-rendered', title: t(`Rendered Animation, ${fps} fps`, `렌더한 애니메이션, ${fps} fps`), icon: 'play', width: 820, height: 600, resizable: true, body, onClose: () => { open = false; for (const b of pictures.values()) b.then((x) => x.close()); } });
    const win = dialog.doc?.defaultView ?? window;
    win.addEventListener('keydown', onKey, true);
    const tick = () => {
      if (!open) { win.removeEventListener('keydown', onKey, true); return; }
      if (at.playing) {
        const passed = Math.floor(((performance.now() - at.since) / 1000) * fps);
        const want = at.from + passed;
        if (want >= frames.length && !at.loop) { go(frames.length - 1); run(false); } else if (want % frames.length !== shown) go(want % frames.length);
      }
      win.requestAnimationFrame(tick);
    };
    tick();
  };
  register({ id: 'render.play_rendered_anim', en: 'Play Rendered Animation', ko: '렌더한 애니메이션 재생', icon: 'play', key: 'Ctrl+F11', undo: false, poll: () => Boolean(kept?.frames.length), exec: () => { play().catch((error) => showError(t('Could not play the frames', '프레임을 재생할 수 없습니다'), error?.message ?? error)); } });

  // ─────────────── the render in an area, and what was there before
  let shown = null;
  const back = () => {
    if (!shown) return false;
    const { node, editor } = shown;
    shown = null;
    if (!app.screens.holderOf(node) || node.editor !== 'image') return false;
    app.screens.setEditor(node, editor);
    return true;
  };
  register({
    id: 'render.view_show', en: 'Show or Hide the Render', ko: '렌더 결과 보이기·숨기기', icon: 'render-window', key: 'Alt+F11', undo: false, poll: () => Boolean(app.screens && app.renderResult),
    exec: () => {
      if (back()) return undefined;
      const s = app.screens;
      // The largest area gives up its place.
      const size = (m) => { const r = m.root.getBoundingClientRect(); return r.width * r.height; };
      const place = [...s.mounted].filter((m) => m.type !== 'properties' && m.type !== 'outliner').sort((a, b) => size(b) - size(a))[0];
      if (!place) return 'CANCELLED';
      const node = place.area;
      if (node.editor === 'image') { node.state = { ...node.state, source: 'RENDER' }; s.rebuild(node); return undefined; }
      shown = { node, editor: node.editor };
      s.setEditor(node, 'image');
      node.state = { ...node.state, source: 'RENDER' };
      s.rebuild(node);
      return undefined;
    },
  });
  register({ id: 'render.view_cancel', en: 'Put the Render Away', ko: '렌더 결과 닫기', icon: 'close', undo: false, poll: () => Boolean(shown), exec: () => (back() ? undefined : 'CANCELLED') });

  // ─────────────── layered files
  const said = (title) => (error) => showError(title, error?.message ?? error);
  const exrs = async (many) => (await pickFiles(['exr'], many)).sort((a, b) => a.name.localeCompare(b.name));
  const save = (name, bytes) => saveBlobFile(name, new Blob([bytes], { type: 'image/x-exr' }), [{ name: 'OpenEXR', extensions: ['exr'] }]);
  register({
    id: 'cycles.merge_images', en: 'Merge Renders…', ko: '렌더 합치기…', icon: 'join', undo: false, props: [given('input_filepath1'), given('input_filepath2'), given('output_filepath')],
    exec: (_, p) => {
      (async () => {
        const files = await exrs(true);
        if (files.length < 2) { if (files.length) app.status(t('Choose two files of the same picture', '같은 그림의 파일 두 개를 고르세요'), true); return; }
        let bytes = files[0].bytes;
        for (const f of files.slice(1)) bytes = await mergeRenders(bytes, f.bytes);
        const target = await save(p.output_filepath || `${files[0].name.replace(/\.exr$/i, '')}_merged.exr`, bytes);
        if (target) app.status(t(`Merged ${files.length} files`, `파일 ${files.length}개를 합쳤습니다`));
      })().catch(said(t('Could not merge the files', '파일을 합칠 수 없습니다')));
    },
  });
  register({
    id: 'cycles.denoise_animation', en: 'Denoise Rendered Files…', ko: '렌더한 파일 디노이즈…', icon: 'render', undo: false, props: [given('input_filepath'), given('output_filepath')],
    exec: () => {
      (async () => {
        const files = await exrs(true);
        if (!files.length) return;
        const stop = new AbortController();
        const dialog = progressDialog(t('Denoising', '디노이즈'), () => stop.abort());
        const d = denoiseSettings(app.doc.render);
        try {
          for (const [i, f] of files.entries()) {
            dialog.set(i / files.length, f.name);
            const made = await denoiseRender(f.bytes, (request) => denoise({ ...request, prefilter: d.prefilter }, { quality: d.quality, device: d.device, signal: stop.signal, onProgress: (k) => dialog.set((i + k) / files.length, f.name) }));
            await save(`${f.name.replace(/\.exr$/i, '')}_denoised.exr`, made);
          }
          app.status(t(`Denoised ${files.length} files`, `파일 ${files.length}개를 디노이즈했습니다`));
        } catch (error) { if (stop.signal.aborted) app.status(t('Cancelled', '취소됨')); else throw error; } finally { dialog.close(); }
      })().catch(said(t('Could not denoise the files', '파일을 디노이즈할 수 없습니다')));
    },
  });
}
