// Later additions to what the editor does to clips (app.js merges these commands with clip-tools.js):
// there and back, repeating, split screen, a logo painted over, black bars cut off, colours put right,
// detail and noise by AI models, sound levels, music under speech, another background behind a person,
// silence removal with settings, and the ready-made blocks.
import { enhancedSize, enhanceVideo } from '../ai/video.js';
import { cleanSound, noiseModel } from '../ai/noise.js';
import { makeReadyBlock } from '../domain/blocks.js';
import { autoAdjust, blackBars, blurredBehind, boomerang, duck, levelOf, repeatClip, splitScreen, trackBelow, volumeFor } from '../domain/clip-more.js';
import { layoutsFor, MOST } from '../domain/collage.js';
import { pictureMap } from '../domain/motion.js';
import { BACKGROUNDS } from '../domain/presets.js';
import { clipEnd, hasSound, makeClip, mediaOf, newId, projectDuration } from '../domain/project.js';
import { findSilences, loudness, silencesOnTimeline } from '../domain/silence.js';
import { addTrack, clipForMedia, isFree } from '../domain/timeline.js';
import { engine } from '../convert/engine.js';
import { t } from '../i18n.js';
import { readyEngine } from '../tools/kit.js';

const isAbort = (error) => error?.name === 'AbortError';
const stem = (name) => String(name).replace(/\.[^.]+$/, '');
const HOP = 0.05;

/** `extra`: as in clip-tools.js, with replaceSound, removeSilence, importFiles; `tools`: createClipTools' result. */
export function createMoreTools(app, extra, tools) {
  const clips = () => { const p = app.project(); return p ? [...app.selection].map((id) => p.clips.find((c) => c.id === id)).filter(Boolean) : []; };
  const has = (fn) => () => Boolean(fn());
  const video = () => clips().find((c) => c.type === 'video') ?? null;
  const isPicture = (c) => c.type === 'video' || c.type === 'image';
  const picture = () => clips().find(isPicture) ?? null;
  const timed = () => clips().find((c) => c.type === 'video' || c.type === 'audio') ?? null;
  const sounding = () => { const p = app.project(); return clips().filter((c) => hasSound(p, c)); };
  const form = (params) => app.popups.open('form', params);
  const progress = (title, icon, task) => app.ai.withProgress({ title, icon }, task);
  const stopped = (error) => { if (isAbort(error)) app.notify('info', t('engine.stopped')); else throw error; };
  const seconds = (s) => (s >= 90 ? t('more.minutes', { n: Math.round(s / 60) }) : t('more.seconds', { n: Math.max(1, Math.round(s)) }));

  function thereAndBack() {
    const clip = timed();
    app.apply('op.boomerang', (p) => { boomerang(p, clip.id); });
    app.notify('success', t('more.boomerangDone'));
  }

  async function repeat() {
    const clip = clips()[0];
    const answer = await form({
      title: t('more.repeat'), icon: 'repeatClip', ok: t('more.repeatGo'), okIcon: 'repeatClip', note: t('more.repeatNote'),
      fields: [{ key: 'times', type: 'number', label: t('more.repeatTimes'), icon: 'repeatClip', value: 3, min: 2, max: 100 }],
    });
    if (!answer) return;
    app.apply('op.repeat', (p) => { repeatClip(p, clip.id, answer.times); });
    app.notify('success', t('more.repeatDone', { times: answer.times }));
  }

  // ───────────────────────── several clips on one screen

  const screenClips = () => clips().filter(isPicture).sort((a, b) => a.start - b.start);
  async function screens() {
    const list = screenClips();
    const count = Math.min(MOST, list.length);
    const layouts = layoutsFor(count);
    const answer = await form({
      title: t('more.screens'), icon: 'splitScreen', ok: t('more.screensGo'), okIcon: 'splitScreen', note: t('more.screensNote', { count }),
      fields: [
        { key: 'layout', type: 'layouts', label: t('more.layout'), icon: 'splitScreen', value: 0, options: layouts.map((cells, i) => [i, t('more.layoutN', { n: i + 1 }), cells]) },
        { key: 'gap', type: 'number', label: t('more.gap'), icon: 'layout', value: 1, min: 0, max: 8, unit: '%' },
        { key: 'together', type: 'toggle', label: t('more.together'), icon: 'link', value: true },
      ],
    });
    if (!answer) return;
    app.apply('op.screens', (p) => { splitScreen(p, list.slice(0, count).map((c) => c.id), layouts[answer.layout], { gap: answer.gap / 100, together: answer.together }); });
    app.notify('success', t('more.screensDone', { count }));
  }

  // ───────────────────────── the picture

  /** A treated copy of the part a clip plays takes its place. */
  async function replaceWith(clip, blob, name, op) {
    const media = mediaOf(app.project(), clip);
    const [made] = await extra.importBlob(blob, `${stem(media.name)}-${name}.mp4`, { recorded: false });
    if (!made) return;
    app.apply(op, (p) => {
      const c = p.clips.find((x) => x.id === clip.id);
      if (!c) return;
      const length = c.out - c.in;
      c.mediaId = made.id;
      c.in = 0;
      c.out = Math.min(made.duration || length, length);
      c.duration = Math.min(c.duration, c.out / c.speed);
    });
  }

  async function removeLogo() {
    const clip = video();
    const p = app.project();
    if (app.time() < clip.start || app.time() >= clipEnd(clip)) app.seek(clip.start + 0.01);
    const box = await app.preview.pickArea(t('more.logoPick'));
    if (!box) return;
    const info = await readyEngine(app);
    if (!info) return;
    const media = mediaOf(p, clip);
    const map = pictureMap(p, clip, media, app.time() - clip.start);
    const corners = [[box.x, box.y], [box.x + box.w, box.y + box.h]].map(([x, y]) => map.toPicture(x, y));
    const span = (key) => [corners[0][key], corners[1][key]].map((v) => Math.min(1, Math.max(0, v))).sort((a, b) => a - b);
    const [x0, x1] = span('u');
    const [y0, y1] = span('v');
    if (x1 - x0 < 0.005 || y1 - y0 < 0.005) return;
    try {
      const source = await tools.sourceOfMedia(media);
      const options = { logos: [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }], from: Math.max(0, clip.in), to: Math.min(media.duration || clip.out, clip.out), quality: 90 };
      const blob = await progress(t('more.logo'), 'removeLogo', ({ signal, post }) => { post({ text: t('more.logoDoing'), done: 0, total: 100 }); return tools.converted(source, 'mp4', options, { signal, post, info }); });
      await replaceWith(clip, blob, t('more.logoFile'), 'op.removeLogo');
      app.notify('success', t('repair.done', { name: t('more.logo') }));
    } catch (error) { stopped(error); }
  }

  /** A few small pictures spread over a clip (ImageData). */
  async function samplePictures(clip, count = 12, side = 192) {
    const media = mediaOf(app.project(), clip);
    const url = await app.library.url(media);
    const painter = url && await extra.framePainter(media, url);
    if (!painter) throw new Error(t('ai.cannotRead'));
    try {
      const k = side / Math.max(painter.width, painter.height);
      const [w, h] = [Math.max(16, Math.round(painter.width * k)), Math.max(16, Math.round(painter.height * k))];
      const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      const list = [];
      const n = clip.type === 'image' ? 1 : count;
      for (let i = 0; i < n; i += 1) {
        await painter.draw(ctx, w, h, clip.type === 'image' ? 0 : clip.in + ((i + 0.5) / n) * (clip.out - clip.in));
        list.push(ctx.getImageData(0, 0, w, h));
      }
      return list;
    } finally { painter.close?.(); }
  }

  const greyOf = ({ data, width, height }) => { const grey = new Uint8ClampedArray(width * height); for (let i = 0; i < grey.length; i += 1) grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]; return { data: grey, width, height }; };
  async function cutBars() {
    const found = new Map();
    for (const clip of clips().filter(isPicture)) {
      const bars = blackBars((await samplePictures(clip)).map(greyOf));
      if (Object.values(bars).some(Boolean)) found.set(clip.id, bars);
    }
    if (!found.size) { app.notify('info', t('more.barsNone')); return; }
    app.apply('op.cutBars', (p) => { for (const c of p.clips) if (found.has(c.id)) { c.transform.crop = found.get(c.id); c.transform.fit = 'fill'; } });
    app.notify('success', t('more.barsDone', { count: found.size }));
  }

  async function autoColour() {
    const found = new Map();
    for (const clip of clips().filter(isPicture)) found.set(clip.id, autoAdjust(await samplePictures(clip, 8)));
    app.apply('op.autoColour', (p) => { for (const c of p.clips) if (found.has(c.id)) c.adjust = { ...c.adjust, ...found.get(c.id) }; });
    app.notify('success', t('more.autoColourDone', { count: found.size }));
  }

  async function enhance() {
    const clip = video();
    const p = app.project();
    const media = mediaOf(p, clip);
    const url = await app.library.url(media);
    if (!url) return;
    const length = Math.min(media.duration || clip.out, clip.out) - clip.in;
    const size = (scale) => { const s = enhancedSize(media.width, media.height, scale); return `${s.width} × ${s.height}`; };
    const answer = await form({
      title: t('more.enhance'), icon: 'aiEnhance', ok: t('more.enhanceGo'), okIcon: 'aiEnhance', note: t('more.enhanceNote'),
      fields: [{ key: 'scale', type: 'select', label: t('more.enhanceSize'), icon: 'aiUpscale', value: 1, options: [1, 2, 4].map((n) => [n, n === 1 ? t('more.enhanceSame', { size: size(1) }) : `${n}× — ${size(n)}`]) }],
    });
    if (!answer || !await app.ai.ensurePack({ photo: 'upscale' }, t('more.enhance')) || !await readyEngine(app)) return;
    try {
      const source = await tools.sourceOfMedia(media);
      const blob = await progress(t('more.enhance'), 'aiEnhance', async ({ signal, post }) => {
        post({ text: t('ai.stageLoad'), done: 0, total: 0 });
        const painter = await extra.framePainter(media, url);
        try {
          return await enhanceVideo({ painter, source, from: clip.in, to: clip.in + length, fps: Math.min(60, (await engine.probe(source).catch(() => null))?.video?.fps || p.fps), scale: answer.scale }, {
            signal, onProgress: ({ done, total, left }) => post({ text: t('more.enhanceDoing', { left: seconds(left) }), done, total }),
          });
        } finally { painter.close?.(); }
      });
      await replaceWith(clip, blob, t('more.enhanceFile'), 'op.enhance');
      app.notify('success', t('repair.done', { name: t('more.enhance') }));
    } catch (error) { stopped(error); }
  }

  // ───────────────────────── another background behind a person

  const backdrops = () => BACKGROUNDS.slice(16, 40);
  async function askBackground(clip) {
    const others = app.project().media.filter((m) => (m.kind === 'image' || m.kind === 'video') && m.id !== clip.mediaId);
    return form({
      title: t('more.back'), icon: 'backReplace', ok: t('more.backGo'), okIcon: 'backReplace', note: t('more.backNote'),
      fields: [
        { key: 'kind', type: 'segments', label: t('more.backWith'), icon: 'backReplace', value: 'blur', options: [['blur', t('more.backBlurred'), 'backBlur'], ['media', t('more.backPicture'), 'picture'], ['backdrop', t('more.backBackdrop'), 'sparkles'], ['color', t('more.backColour'), 'fillColor']] },
        { key: 'amount', type: 'number', label: t('more.blurAmount'), icon: 'fxBlur', value: 70, min: 10, max: 100, step: 5, unit: '%', show: { kind: 'blur' } },
        { key: 'media', type: 'select', label: t('more.backPicture'), icon: 'picture', show: { kind: 'media' }, options: [...others.map((m) => [m.id, m.name]), ['', t('more.backFile')]] },
        { key: 'backdrop', type: 'select', label: t('more.backBackdrop'), icon: 'sparkles', show: { kind: 'backdrop' }, options: backdrops().map((b) => [b.id, app.language() === 'en' ? b.en : b.ko]) },
        { key: 'color', type: 'color', label: t('more.backColour'), icon: 'fillColor', value: '#2563eb', show: { kind: 'color' } },
      ],
    });
  }
  async function background(kind = null) {
    const clip = picture();
    const answer = kind ? { kind } : await askBackground(clip);
    if (!answer) return;
    let media = null;
    if (answer.kind === 'media') {
      media = answer.media ? app.project().media.find((m) => m.id === answer.media) : await extra.importPicture();
      if (!media) return;
    }
    await app.ai.toggleRemoveBg(true, [clip]);
    if (!app.project().clips.find((c) => c.id === clip.id)?.removeBg) return; // stopped
    app.apply('op.background', (p) => {
      const c = p.clips.find((x) => x.id === clip.id);
      if (answer.kind === 'blur') { blurredBehind(p, c, (answer.amount ?? 70) / 100); return; }
      const shared = { start: c.start, duration: c.duration };
      let made;
      if (media) {
        made = Object.assign(clipForMedia(media), shared, { muted: true });
        if (made.type === 'video') { made.duration = Math.min(c.duration, media.duration); made.in = 0; made.out = made.duration; }
      } else made = makeClip('background', { ...shared, generator: answer.kind === 'color' ? { ...BACKGROUNDS[0].generator, colors: [answer.color] } : { ...BACKGROUNDS.find((b) => b.id === answer.backdrop).generator } });
      made.transform.fit = 'fill';
      made.trackId = trackBelow(p, c).id;
      p.clips.push(made);
    });
    app.notify('success', t('more.backDone'));
  }

  // ───────────────────────── sound

  async function aiNoise() {
    const clip = sounding()[0];
    const media = mediaOf(app.project(), clip);
    if (!await readyEngine(app)) return;
    const answer = await form({
      title: t('more.noise'), icon: 'aiNoise', ok: t('more.noiseGo'), okIcon: 'aiNoise', note: t('more.noiseNote'),
      fields: [{ key: 'kind', type: 'segments', label: t('more.noiseKind'), icon: 'speech', value: 'std', options: ['std', 'cb', 'mp'].map((id) => [id, t(`more.noise.${id}`)]) }],
    });
    if (!answer) return;
    try {
      const source = await tools.sourceOfMedia(media);
      const blob = await progress(t('more.noise'), 'aiNoise', async ({ signal, post }) => {
        post({ text: t('ai.stageLoad'), done: 0, total: 0 });
        const model = await noiseModel(answer.kind);
        post({ text: t('more.noiseDoing'), done: 0, total: 100 });
        return cleanSound(source, model, { signal, seconds: media.duration, onProgress: (p) => post({ done: Math.round(p.value * 100), total: 100 }) });
      });
      await extra.replaceSound(clip, blob, `${stem(media.name)}-${t('more.noiseFile')}.wav`, 'op.aiNoise');
    } catch (error) { stopped(error); }
  }

  /** Loudness of a clip's source with its peak: { db, hop, peak }. */
  const measured = new Map();
  async function measure(clip) {
    if (measured.has(clip.mediaId)) return measured.get(clip.mediaId);
    const sound = await extra.clipSound(clip);
    if (!sound) return null;
    let peak = 0;
    for (const ch of sound.channels) for (let i = 0; i < ch.length; i += 7) { const v = Math.abs(ch[i]); if (v > peak) peak = v; }
    const result = { ...loudness(sound.channels, sound.rate, HOP), peak };
    measured.set(clip.mediaId, result);
    return result;
  }
  const levelIn = (clip, m) => levelOf(m.db, Math.floor(clip.in / m.hop), Math.ceil(clip.out / m.hop));

  async function levelSounds() {
    const p = app.project();
    const list = sounding().length ? sounding() : p.clips.filter((c) => hasSound(p, c) && !c.muted);
    const answer = await form({
      title: t('more.level'), icon: 'levelSound', ok: t('more.levelGo'), okIcon: 'levelSound', note: t('more.levelNote', { count: list.length }),
      fields: [{ key: 'target', type: 'segments', label: t('more.levelTarget'), icon: 'levelSound', value: -18, options: [[-24, t('more.level.quiet')], [-18, t('more.level.normal')], [-13, t('more.level.loud')]] }],
    });
    if (!answer) return;
    app.notify('info', t('notice.analysing'));
    const volumes = new Map();
    for (const clip of list) { const m = await measure(clip); if (m) volumes.set(clip.id, volumeFor(levelIn(clip, m), m.peak, answer.target)); }
    app.apply('op.level', (proj) => {
      for (const c of proj.clips) {
        if (!volumes.has(c.id)) continue;
        const k = volumes.get(c.id) / (c.volume || 1);
        c.volume = volumes.get(c.id);
        for (const key of c.keyframes?.volume ?? []) key.v = Math.min(4, key.v * k);
      }
    });
    app.notify('success', t('more.levelDone', { count: volumes.size }));
  }

  /** Where a clip is loud enough to be speech: what is not quiet for long, in timeline seconds. */
  async function loudParts(clip) {
    const m = await measure(clip);
    if (!m) return [];
    const quiet = silencesOnTimeline(clip, findSilences(m, { threshold: Math.max(-45, levelIn(clip, m) - 18), minDuration: 0.5, padding: 0.1 }));
    const out = [];
    let at = clip.start;
    for (const q of [...quiet, { start: clipEnd(clip), end: clipEnd(clip) }]) { if (q.start - at > 0.1) out.push({ start: at, end: q.start }); at = Math.max(at, q.end); }
    return out;
  }

  async function duckMusic() {
    const p = app.project();
    const music = sounding().find((c) => c.type === 'audio');
    const speech = p.clips.filter((c) => c.id !== music.id && c.mediaId !== music.mediaId && hasSound(p, c) && !c.muted && c.start < clipEnd(music) && clipEnd(c) > music.start);
    if (!speech.length) { app.notify('info', t('more.duckNone')); return; }
    const answer = await form({
      title: t('more.duck'), icon: 'duckMusic', ok: t('more.duckGo'), okIcon: 'duckMusic', note: t('more.duckNote'),
      fields: [
        { key: 'low', type: 'number', label: t('more.duckLow'), icon: 'levelSound', value: 25, min: 0, max: 80, step: 5, unit: '%' },
        { key: 'fall', type: 'number', label: t('more.duckFall'), icon: 'clock', value: 0.3, min: 0.1, max: 2, step: 0.1, unit: 's' },
        { key: 'rise', type: 'number', label: t('more.duckRise'), icon: 'clock', value: 0.8, min: 0.1, max: 4, step: 0.1, unit: 's' },
      ],
    });
    if (!answer) return;
    app.notify('info', t('notice.analysing'));
    const ranges = [];
    for (const clip of speech) ranges.push(...await loudParts(clip));
    if (!ranges.length) { app.notify('info', t('more.duckNone')); return; }
    app.apply('op.duck', (proj) => { duck(proj.clips.find((c) => c.id === music.id), ranges, { low: answer.low / 100, fall: answer.fall, rise: answer.rise }); });
    app.notify('success', t('more.duckDone', { count: ranges.length }));
  }

  // ───────────────────────── ready-made blocks

  /** `id`: a ready-made block, or a block already made ({ duration, clips with layers }: asset packs). */
  function addReadyBlock(id, at = null) {
    if (!app.project()) app.newProject({ silent: true });
    const p = app.project();
    const chosen = clips().filter((c) => c.mediaId).map((c) => mediaOf(p, c));
    const media = (chosen.length ? chosen : p.media).filter((m) => m && (m.kind === 'image' || m.kind === 'video'));
    const block = typeof id === 'object' ? id : makeReadyBlock(id, { language: app.language(), width: p.width, height: p.height, media });
    const full = block.clips.some((c) => c.layer === 0);
    app.apply('op.block', (proj) => {
      const start = at ?? Math.min(app.time(), projectDuration(proj));
      const inside = proj.clips.some((c) => c.start < start - 0.02 && clipEnd(c) > start + 0.02);
      // A block that fills the frame makes room for itself between two clips; inside a clip it lies over it.
      if (full && !inside) for (const c of proj.clips) if (c.start >= start - 0.02) c.start += block.duration;
      const end = start + block.duration;
      let front = proj.tracks.findIndex((tr) => tr.kind === 'visual' && proj.clips.some((c) => c.trackId === tr.id && c.start < end && clipEnd(c) > start));
      if (front < 0) front = proj.tracks.filter((tr) => tr.kind === 'visual').length;
      app.selection.clear();
      for (const layer of [...new Set(block.clips.map((c) => c.layer))].sort((a, b) => a - b)) {
        const list = block.clips.filter((c) => c.layer === layer);
        // Clips that overlap within a layer go on tracks of their own.
        for (const own of list) {
          const fits = (tr) => tr.kind === 'visual' && !tr.locked && !tr.hidden && isFree(proj, tr.id, start + own.start, start + own.start + own.duration);
          let index = front - 1;
          while (index >= 0 && !fits(proj.tracks[index])) index -= 1;
          const same = proj.tracks[front];
          const track = same && list.some((c) => c.track === same.id) && fits(same) ? same : index >= 0 ? proj.tracks[index] : addTrack(proj, 'visual', 0);
          front = proj.tracks.indexOf(track);
          own.track = track.id;
          const { layer: l, track: tr, ...fields } = own;
          const clip = { ...fields, id: newId('c'), start: start + own.start, trackId: track.id };
          proj.clips.push(clip);
          app.selection.add(clip.id);
        }
      }
    });
  }

  // ───────────────────────── silence with settings

  async function silence() {
    const s = app.settings();
    const answer = await form({
      title: t('action.removeSilence'), icon: 'removeSilence', ok: t('more.silenceGo'), okIcon: 'removeSilence', note: t('more.silenceNote'),
      fields: [
        { key: 'threshold', type: 'number', label: t('more.silenceLevel'), icon: 'levelSound', value: s.silenceThreshold, min: -70, max: -15, unit: 'dB' },
        { key: 'min', type: 'number', label: t('more.silenceMin'), icon: 'clock', value: s.silenceMin, min: 0.1, max: 10, step: 0.1, unit: 's' },
        { key: 'padding', type: 'number', label: t('more.silencePad'), icon: 'clock', value: s.silencePadding, min: 0, max: 1, step: 0.05, unit: 's' },
      ],
    });
    if (!answer) return;
    app.updateSettings({ silenceThreshold: answer.threshold, silenceMin: answer.min, silencePadding: answer.padding }, { quiet: true });
    await extra.removeSilence();
  }

  const pictures = () => clips().some(isPicture);
  const commands = {
    boomerang: { icon: 'boomerang', label: 'more.boomerang', enabled: has(timed), run: thereAndBack },
    repeatClip: { icon: 'repeatClip', label: 'more.repeat', enabled: () => clips().length > 0, run: repeat },
    splitScreen: { icon: 'splitScreen', label: 'more.screens', enabled: () => screenClips().length > 1, run: screens },
    removeLogo: { icon: 'removeLogo', label: 'more.logo', enabled: () => Boolean(video()) && !video().sphere, run: removeLogo },
    cutBars: { icon: 'cropBars', label: 'more.bars', enabled: pictures, run: cutBars },
    autoColour: { icon: 'autoColour', label: 'more.autoColour', enabled: pictures, run: autoColour },
    aiEnhance: { icon: 'aiEnhance', label: 'more.enhance', enabled: has(video), run: enhance },
    blurBackground: { icon: 'backBlur', label: 'more.backBlur', enabled: has(picture), run: () => background('blur') },
    changeBackground: { icon: 'backReplace', label: 'more.back', enabled: has(picture), run: () => background() },
    aiNoise: { icon: 'aiNoise', label: 'more.noise', enabled: () => sounding().length > 0, run: aiNoise },
    levelSounds: { icon: 'levelSound', label: 'more.level', enabled: () => Boolean(app.project()?.clips.some((c) => hasSound(app.project(), c))), run: levelSounds },
    duckMusic: { icon: 'duckMusic', label: 'more.duck', enabled: () => sounding().some((c) => c.type === 'audio'), run: duckMusic },
    removeSilence: { icon: 'removeSilence', label: 'action.removeSilence', enabled: () => sounding().length > 0, run: silence },
  };
  return { commands, addReadyBlock };
}

/** The menus the commands sit in. */
export const MORE_SUBMENUS = {
  soundTools: { icon: 'soundTools', items: ['levelSounds', 'duckMusic', '-', 'removeSilence', 'denoise', 'cleanVoice', 'aiNoise'] },
  person: { icon: 'aiCutout', items: ['aiRemoveBg', 'blurBackground', 'changeBackground'] },
};
