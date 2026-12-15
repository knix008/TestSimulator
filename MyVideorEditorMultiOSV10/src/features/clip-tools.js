// What the editor does to clips beyond plain editing (app.js creates this with its API):
//
//  - the picture put right by FFmpeg: shaking, noise, interlacing, smooth slow motion;
//  - following something in a video (domain/track.js): an area, a text, an arrow or another clip goes
//    with it, or the frame itself does; a wide video made upright by following what matters;
//  - cuts where the scene changes, markers and cuts on the beat of the music;
//  - areas that hide or highlight, colour tables from a file, copying a look, saved blocks of clips;
//  - media the browser cannot play, turned into a copy it can.
import { findBeats } from '../domain/beats.js';
import { parseLut, packLut } from '../domain/lut.js';
import { copyStyle, cutToBeats, onTimeline, pasteStyle, pictureMap, reframe, setPath, splitAtTimes, trackAbove } from '../domain/motion.js';
import { clipEnd, hasSound, isVisual, makeClip, mediaOf, newId } from '../domain/project.js';
import { sceneChanges } from '../domain/scenes.js';
import { addMarker, pasteClips } from '../domain/timeline.js';
import { focusOf, smooth, Tracker } from '../domain/track.js';
import { convertSteps } from '../convert/args.js';
import { engine, sourceOf, Stopped } from '../convert/engine.js';
import { formatOf } from '../convert/formats.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { pickSources, readyEngine } from '../tools/kit.js';

const FPS = 15; // frames a second looked at when following
const MOST_FRAMES = 1500;
const SIDE = 320;
const isAbort = (error) => error?.name === 'AbortError';
const stem = (name) => String(name).replace(/\.[^.]+$/, '');

/** `extra`: { framePainter(media, url), clipSound(clip), importBlob, ask, setBlade(on), blade(), updateSettings, refreshAll }. */
export function createClipTools(app, extra) {
  const clips = () => { const p = app.project(); return p ? [...app.selection].map((id) => p.clips.find((c) => c.id === id)).filter(Boolean) : []; };
  const primary = () => clips()[0] ?? null;
  const video = () => clips().find((c) => c.type === 'video') ?? null;
  const flatVideo = () => { const c = video(); return c && !c.sphere ? c : null; };
  const progress = (title, icon, task) => app.ai.withProgress({ title, icon }, task);
  let style = null;

  /** The file of a media item, for FFmpeg. */
  async function sourceOfMedia(media) {
    const named = /\.\w{2,5}$/.test(media.name) ? media.name : `${media.name}.${media.generated ? 'wav' : 'mp4'}`;
    if (app.desktop && media.path && (await native.pathsExist([media.path]).catch(() => [false]))[0]) return { name: named, path: media.path };
    const url = await app.library.url(media);
    if (!url) throw new Error(t('media.missingNamed', { name: media.name }));
    return { ...sourceOf(new File([await (await fetch(url)).blob()], named)) };
  }

  /** Runs a conversion of a media file and answers its Blob. */
  async function converted(source, format, options, { signal, post, info }) {
    const facts = await engine.probe(source);
    const def = formatOf(format);
    const length = options.to ? options.to - (options.from ?? 0) : facts.duration;
    const result = await engine.run({
      inputs: [source], target: { ext: def.ext }, type: def.mime ?? '', seconds: length, signal,
      onProgress: (p) => post({ done: Math.round(p.value * 100), total: 100 }),
      build: ({ inputs, output, passlog }) => convertSteps({ input: inputs[0], output, format, source: facts, options, encoders: info.encoders, passlog }).map((s) => s.args),
    });
    return engine.blob(result, def.mime ?? { video: 'video/mp4', audio: 'audio/mp4', image: 'image/png' }[def.kind]);
  }

  // ───────────────────────── the picture put right

  const REPAIRS = {
    stabilize: { options: () => ({ stabilize: 60 }), icon: 'stabilize' },
    denoiseVideo: { options: () => ({ denoise: 45 }), icon: 'denoiseVideo' },
    deinterlace: { options: () => ({ deinterlace: true }), icon: 'deinterlace' },
    smoothSlow: { options: (clip, p) => ({ interpolate: Math.min(240, Math.ceil(p.fps / clip.speed)) }), icon: 'speedClip' },
  };

  /** Makes a treated copy of the part a clip plays and puts it in the clip's place (one undo step). */
  async function repair(kind) {
    const p = app.project();
    const clip = video();
    if (!clip) return;
    if (kind === 'smoothSlow' && clip.speed >= 1) { app.notify('info', t('repair.slowFirst')); return; }
    const info = await readyEngine(app);
    if (!info) return;
    const media = mediaOf(p, clip);
    const title = t(`repair.${kind}`);
    try {
      const source = await sourceOfMedia(media);
      const from = Math.max(0, clip.in);
      const to = Math.min(media.duration || clip.out, clip.out);
      const blob = await progress(title, REPAIRS[kind].icon, ({ signal, post }) => { post({ text: t(`repair.${kind}Doing`), done: 0, total: 100 }); return converted(source, 'mp4', { ...REPAIRS[kind].options(clip, p), from, to, quality: 88 }, { signal, post, info }); });
      const [made] = await extra.importBlob(blob, `${stem(media.name)}-${t(`repair.${kind}File`)}.mp4`, { recorded: false });
      if (!made) return;
      app.apply(`op.${kind}`, (proj) => {
        const c = proj.clips.find((x) => x.id === clip.id);
        if (!c) return;
        c.mediaId = made.id;
        c.in = 0;
        c.out = Math.min(made.duration || to - from, to - from);
        c.duration = Math.min(c.duration, c.out / c.speed);
      });
      app.notify('success', t('repair.done', { name: title }));
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else throw error; }
  }

  // ───────────────────────── following

  /** The clip's frames, small: [{ t, data }] of grey (or RGBA) pictures, with the picture's size. */
  async function frames(clip, { fps = FPS, side = SIDE, colour = false, signal, post }) {
    const media = mediaOf(app.project(), clip);
    const url = await app.library.url(media);
    const painter = url && await extra.framePainter(media, url);
    if (!painter) throw new Error(t('ai.cannotRead'));
    try {
      const k = side / Math.max(painter.width, painter.height);
      const [w, h] = [Math.max(16, Math.round(painter.width * k)), Math.max(16, Math.round(painter.height * k))];
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const count = Math.max(2, Math.min(MOST_FRAMES, Math.ceil(clip.duration * fps)));
      const list = new Array(count);
      const order = [...list.keys()];
      if (clip.reverse) order.reverse(); // a file is read forwards
      for (const [n, i] of order.entries()) {
        if (signal.aborted) throw new Stopped();
        const local = (i / (count - 1)) * Math.max(0, clip.duration - 0.02);
        await painter.draw(ctx, w, h, clip.reverse ? clip.out - local * clip.speed : clip.in + local * clip.speed);
        const { data } = ctx.getImageData(0, 0, w, h);
        let picture = data;
        if (!colour) { picture = new Uint8ClampedArray(w * h); for (let q = 0, j = 0; q < picture.length; q += 1, j += 4) picture[q] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]; }
        list[i] = { t: local, data: picture, width: w, height: h };
        post({ text: t('track.reading'), done: n + 1, total: count });
      }
      return { list, width: painter.width, height: painter.height };
    } finally { painter.close?.(); }
  }

  /** The user marks something in the preview; it is followed through the whole clip, both ways from the playhead. */
  async function follow(clip) {
    const p = app.project();
    if (app.time() < clip.start || app.time() >= clipEnd(clip)) app.seek(clip.start + 0.01);
    const box = await app.preview.pickArea(t('track.pick'));
    if (!box) return null;
    return progress(t('track.title'), 'trackMotion', async ({ signal, post }) => {
      const { list, width, height } = await frames(clip, { signal, post });
      const picture = { width, height };
      const at = app.time() - clip.start;
      const first = list.reduce((best, f, i) => (Math.abs(f.t - at) < Math.abs(list[best].t - at) ? i : best), 0);
      const map = pictureMap(p, clip, picture, at);
      const corners = [[box.x, box.y], [box.x + box.w, box.y + box.h]].map(([x, y]) => map.toPicture(x, y));
      const [u0, u1] = [corners[0].u, corners[1].u].sort((a, b) => a - b);
      const [v0, v1] = [corners[0].v, corners[1].v].sort((a, b) => a - b);
      const start = { x: u0, y: v0, w: u1 - u0, h: v1 - v0 };
      const found = new Array(list.length).fill(null);
      found[first] = { ...start, found: true };
      for (const step of [1, -1]) {
        const tracker = new Tracker(list[first], start);
        let lost = 0;
        for (let i = first + step; i >= 0 && i < list.length; i += step) {
          if (signal.aborted) throw new Stopped();
          const place = tracker.next(list[i]);
          lost = place.found ? 0 : lost + 1;
          if (lost > FPS * 2) break; // gone for two seconds: the end of the path
          if (place.found) found[i] = place;
          if (i % 8 === 0) { post({ text: t('track.following'), done: Math.abs(i - first), total: step > 0 ? list.length - first : first }); await new Promise((r) => setTimeout(r)); }
        }
      }
      const seen = found.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
      const raw = seen.map((i) => ({ t: list[i].t, u: found[i].x + found[i].w / 2, v: found[i].y + found[i].h / 2, size: found[i].w / start.w }));
      const even = (key, r) => smooth(raw.map((q) => q[key]), r);
      const [us, vs, sizes] = [even('u', 1), even('v', 1), even('size', 3)];
      const points = raw.map((q, i) => ({ t: q.t, u: us[i], v: vs[i], size: sizes[i] }));
      return { points, picture, box, at, whole: seen.length >= list.length * 0.97 };
    });
  }

  /** The followed points on the frame: [{ t, x, y, scale }] in the clip's time. */
  const onFrame = (p, clip, { points, picture, at }) => { const base = pictureMap(p, clip, picture, at).width; return points.map((q) => { const map = pictureMap(p, clip, picture, q.t); return { t: q.t, ...map.toFrame(q.u, q.v), scale: (q.size * map.width) / base }; }); };

  async function track(what) {
    const selected = clips();
    const clip = flatVideo();
    if (!clip) return;
    const other = what === 'attach' ? selected.find((c) => c.id !== clip.id && isVisual(c)) : null;
    if (what === 'attach' && !other) { app.notify('info', t('track.attachHint')); return; }
    try {
      const result = await follow(clip);
      if (!result) return;
      if (result.points.length < 3) { app.notify('error', t('track.lost')); return; }
      app.apply('op.track', (p) => {
        const c = p.clips.find((x) => x.id === clip.id);
        if (what === 'reframe') { reframe(p, c, result.picture, result.points, { zoom: Math.min(3, Math.max(1, zoomFor(p, c, result))), radius: 8 }); return; }
        const path = onFrame(p, c, result);
        const [from, to] = [path[0].t, path[path.length - 1].t];
        const local = (list, start) => list.map((q) => ({ ...q, t: Math.max(0, c.start + q.t - start) }));
        if (other) {
          const o = p.clips.find((x) => x.id === other.id);
          const now = path.reduce((best, q) => (Math.abs(q.t - result.at) < Math.abs(best.t - result.at) ? q : best));
          const inside = path.filter((q) => c.start + q.t >= o.start - 0.1 && c.start + q.t <= clipEnd(o) + 0.1);
          setPath(o, local(inside, o.start).map((q) => ({ t: Math.min(o.duration, q.t), x: o.transform.x + q.x - now.x, y: o.transform.y + q.y - now.y })));
          return;
        }
        const { box } = result;
        const span = { start: c.start + from, duration: Math.max(0.2, to - from + 1 / FPS) };
        if (c.start + to >= clipEnd(c) - 0.2) span.duration = clipEnd(c) - span.start;
        let made;
        if (what === 'text') made = makeClip('text', { ...span, name: t('text.default'), text: { content: t('text.default'), size: 64, width: 0.5 }, animIn: 'fade', animOut: 'fade' });
        else if (what === 'arrow') made = makeClip('shape', { ...span, shape: { kind: 'arrowDown', fill: '#ff3b30', stroke: '#ffffff', strokeWidth: 3, w: 0.06, h: 0.16 }, animIn: 'pop', animOut: 'fade' });
        else made = makeClip('shape', { ...span, name: t(`area.${what}`), shape: areaShape(what, { w: box.w * 1.18, h: box.h * 1.18 }) });
        const lift = what === 'text' ? box.h / 2 + 0.06 : what === 'arrow' ? box.h / 2 + 0.1 : 0;
        setPath(made, local(path, span.start).map((q) => ({ t: Math.min(made.duration, q.t), x: q.x, y: q.y - lift * q.scale, ...(lift ? {} : { scale: q.scale }) })));
        made.trackId = trackAbove(p, c, made.start, clipEnd(made)).id;
        p.clips.push(made);
        app.selection.clear();
        app.selection.add(made.id);
      });
      app.notify(result.whole ? 'success' : 'info', t(result.whole ? 'track.done' : 'track.doneTo', { time: (clip.start + result.points[result.points.length - 1].t).toFixed(1) }));
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else throw error; }
  }

  /** How far to go in when the frame follows: the object takes about a third of it. */
  function zoomFor(p, clip, { box, picture }) {
    const same = Math.abs(p.width / p.height - picture.width / picture.height) < 0.1;
    return same ? 0.34 / Math.max(box.w, box.h) : 1;
  }

  /** A wide video in an upright frame (or the other way round): the view goes where something happens. */
  async function autoReframe() {
    const p = app.project();
    const clip = flatVideo();
    if (!clip) return;
    try {
      await progress(t('reframe.title'), 'reframe', async ({ signal, post }) => {
        const { list, width, height } = await frames(clip, { fps: 6, side: 160, colour: true, signal, post });
        let before = null;
        const points = list.map((f) => {
          const focus = focusOf(f, before);
          let change = 0;
          if (before) { for (let i = 0; i < focus.grey.length; i += 1) change += Math.abs(focus.grey[i] - before[i]); change /= focus.grey.length; }
          before = focus.grey;
          return { t: f.t, u: focus.x, v: focus.y, cut: change > 32 };
        });
        const same = Math.abs(p.width / p.height - width / height) < 0.1;
        app.apply('op.reframe', (proj) => reframe(proj, proj.clips.find((c) => c.id === clip.id), { width, height }, points, { zoom: same ? 1.35 : 1, radius: 7 }));
      });
      app.notify('success', t('reframe.done'));
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else throw error; }
  }

  // ───────────────────────── scenes and beats

  async function detectScenes() {
    const p = app.project();
    const clip = video();
    if (!clip || !await readyEngine(app)) return;
    const media = mediaOf(p, clip);
    try {
      const source = await sourceOfMedia(media);
      const times = await progress(t('scenes.title'), 'sceneSplit', ({ signal, post }) => { post({ text: t('scenes.looking'), done: 0, total: 100 }); return sceneChanges(source, 60, { seconds: media.duration, signal, onProgress: (q) => post({ done: Math.round(q.value * 100), total: 100 }) }); });
      let made = 0;
      const cuts = onTimeline(clip, times);
      if (cuts.length) app.apply('op.scenes', (proj) => { made = splitAtTimes(proj, clip.id, cuts); });
      app.notify(made ? 'success' : 'info', made ? t('scenes.done', { count: made + 1 }) : t('scenes.none'));
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else throw error; }
  }

  const musicClip = () => { const p = app.project(); return p ? clips().find((c) => hasSound(p, c)) ?? p.clips.find((c) => c.type === 'audio') ?? null : null; };
  const BEAT = '#e879f9';
  async function beatMarkers() {
    const clip = musicClip();
    if (!clip) return;
    app.notify('info', t('notice.analysing'));
    await new Promise((r) => setTimeout(r, 30));
    const sound = await extra.clipSound(clip);
    if (!sound) { app.notify('error', t('inspector.noSound')); return; }
    const { beats, bpm } = findBeats(sound.channels, sound.rate);
    const times = onTimeline(clip, beats);
    if (!times.length) { app.notify('info', t('beats.none')); return; }
    app.apply('op.beats', (p) => {
      p.markers = p.markers.filter((m) => m.color !== BEAT);
      times.forEach((time, i) => { const m = addMarker(p, time, t('beats.marker', { n: i + 1 })); const marker = m?.id ? m : p.markers[p.markers.length - 1]; marker.color = BEAT; });
    });
    app.notify('success', t('beats.done', { count: times.length, bpm: Math.round(bpm) }));
  }
  function beatCuts() {
    const p = app.project();
    const ids = clips().filter(isVisual).map((c) => c.id);
    const beats = p.markers.map((m) => m.time).sort((a, b) => a - b);
    let changed = 0;
    app.apply('op.beatCuts', (proj) => { changed = cutToBeats(proj, ids, beats); });
    app.notify(changed ? 'success' : 'info', changed ? t('beats.cut', { count: changed }) : t('beats.cutNone'));
  }
  function splitAtMarkers() {
    const p = app.project();
    const times = p.markers.map((m) => m.time).sort((a, b) => a - b);
    let made = 0;
    app.apply('op.split', (proj) => { for (const c of clips()) made += splitAtTimes(proj, c.id, times.filter((x) => x > c.start && x < clipEnd(c)), 0.1); });
    app.notify(made ? 'success' : 'info', made ? t('beats.split', { count: made }) : t('beats.cutNone'));
  }

  // ───────────────────────── areas, colour tables, 360°

  const areaShape = (area, { w = 0.3, h = 0.3 } = {}) => ({ kind: area === 'pixelate' ? 'rect' : area === 'blur' ? 'rounded' : 'ellipse', fill: '#000000', stroke: area === 'magnify' ? '#ffffff' : '', strokeWidth: area === 'magnify' ? 3 : 0, area, areaAmount: area === 'magnify' ? 0.3 : 0.5, w, h });
  function addArea(area) {
    const p = app.project();
    const start = app.time();
    const wide = p.width / p.height;
    app.apply('op.addClip', (proj) => {
      const base = flatVideo() ?? proj.clips.find((c) => isVisual(c) && start >= c.start && start < clipEnd(c));
      const clip = makeClip('shape', { start, duration: app.settings().textSeconds, name: t(`area.${area}`), shape: areaShape(area, wide > 1 ? { w: 0.3, h: 0.3 * wide * 0.7 } : { w: 0.45, h: 0.45 * wide }) });
      clip.trackId = trackAbove(proj, base ?? { trackId: proj.tracks[0].id }, start, clipEnd(clip)).id;
      proj.clips.push(clip);
      app.selection.clear();
      app.selection.add(clip.id);
    });
    app.updateSettings({ rightRail: 'shape' }, { quiet: true });
    app.openInspector(primary().id);
  }

  async function importLut() {
    const [picked] = await pickSources(app, [], { multiple: false, extensions: ['cube', '3dl'] });
    if (!picked) return;
    const text = picked.file ? await picked.file.text() : await native.readTextFile(picked.path, 'lut');
    let entry;
    try { const table = parseLut(text, picked.name); entry = packLut(table, { id: newId('l'), name: table.title || stem(picked.name) }); } catch { throw new Error(t('lut.bad', { name: picked.name })); }
    const ids = clips().filter(isVisual).map((c) => c.id);
    app.apply('op.lut', (p) => {
      const known = p.luts.find((l) => l.data === entry.data);
      if (!known) p.luts.push(entry);
      for (const c of p.clips) if (ids.includes(c.id)) c.lut = (known ?? entry).id;
    });
    app.notify('success', t('lut.added', { name: entry.name }));
  }

  // ───────────────────────── looks and blocks

  function copyLook() { const clip = primary(); style = copyStyle(clip); app.notify('info', t('style.copied')); app.renderToolbarState?.(); }
  function pasteLook(what) {
    let count = 0;
    app.apply('op.style', () => { for (const c of clips()) if (pasteStyle(c, style, what)) count += 1; });
    app.notify('success', t('style.pasted', { count }));
  }

  /** Saves the selected clips as a block that can be put into any video. */
  async function saveBlock() {
    const p = app.project();
    const list = clips();
    const answer = await app.popups.open('prompt', { title: t('blocks.save'), label: t('blocks.name'), value: list[0].name || t('blocks.untitled'), icon: 'template' });
    if (!answer || !('value' in answer)) return;
    const start = Math.min(...list.map((c) => c.start));
    const copy = JSON.parse(JSON.stringify(list)).map((c) => ({ ...c, start: c.start - start, lut: '' }));
    const media = p.media.filter((m) => list.some((c) => c.mediaId === m.id)).map((m) => ({ ...m, thumb: null }));
    const block = { id: newId('b'), name: String(answer.value).trim() || t('blocks.untitled'), aspect: p.aspect, duration: Math.max(...copy.map((c) => c.start + c.duration)), clips: copy, media };
    app.updateSettings({ blocks: [block, ...app.settings().blocks].slice(0, 60) }, { quiet: true });
    app.railOpen('templates');
    app.notify('success', t('blocks.saved', { name: block.name }));
  }
  function addBlock(id, at = null) {
    const block = app.settings().blocks.find((b) => b.id === id);
    if (!block) return;
    if (!app.project()) app.newProject({ silent: true });
    app.apply('op.paste', (p) => {
      for (const m of block.media) if (!p.media.some((x) => x.id === m.id)) p.media.push(JSON.parse(JSON.stringify(m)));
      const made = pasteClips(p, JSON.parse(JSON.stringify(block.clips)), at ?? app.time());
      app.selection.clear();
      for (const c of made) app.selection.add(c.id);
    });
  }
  const removeBlock = (id) => { app.updateSettings({ blocks: app.settings().blocks.filter((b) => b.id !== id) }, { quiet: true }); app.railOpen('templates'); };

  // ───────────────────────── media the browser cannot play

  /** Turns media that cannot be shown here into copies that can (MP4, M4A or PNG), in their place. */
  async function makePlayable(ids) {
    const p = app.project();
    const list = p.media.filter((m) => ids.includes(m.id) && app.library.unplayable.has(m.id));
    if (!list.length) return;
    const info = await readyEngine(app);
    if (!info) return;
    try {
      await progress(t('playable.title'), 'toolConverter', async ({ signal, post }) => {
        for (const [i, media] of list.entries()) {
          post({ text: `${media.name}${list.length > 1 ? ` (${i + 1}/${list.length})` : ''}`, done: 0, total: 100 });
          const source = await sourceOfMedia(media);
          const format = { video: 'mp4', audio: 'm4a', image: 'png' }[media.kind];
          const blob = await converted(source, format, { quality: 85 }, { signal, post, info });
          await extra.replaceMedia(media.id, blob, `${stem(media.name)}.${format}`);
        }
      });
      app.notify('success', t('playable.done', { count: list.length }));
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else app.showError('playable.failed', error); }
  }

  const has = (fn) => () => Boolean(fn());
  const commands = {
    stabilize: { icon: 'stabilize', label: 'repair.stabilize', enabled: has(video), run: () => repair('stabilize') },
    denoiseVideo: { icon: 'denoiseVideo', label: 'repair.denoiseVideo', enabled: has(video), run: () => repair('denoiseVideo') },
    deinterlace: { icon: 'deinterlace', label: 'repair.deinterlace', enabled: has(video), run: () => repair('deinterlace') },
    smoothSlow: { icon: 'smoothSlow', label: 'repair.smoothSlow', enabled: () => (video()?.speed ?? 1) < 1, run: () => repair('smoothSlow') },
    ...Object.fromEntries([['blur', 'fxBlur'], ['pixelate', 'conceal'], ['spotlight', 'highlightArea'], ['magnify', 'magnifyArea']].flatMap(([id, icon]) => [
      [`track:${id}`, { icon, label: `track.${id}`, enabled: has(flatVideo), run: () => track(id) }],
      [`area:${id}`, { icon, label: `area.${id}`, enabled: has(app.project), run: () => addArea(id) }],
    ])),
    'track:text': { icon: 'textTitle', label: 'track.text', enabled: has(flatVideo), run: () => track('text') },
    'track:arrow': { icon: 'arrowDown', label: 'track.arrow', enabled: has(flatVideo), run: () => track('arrow') },
    'track:attach': { icon: 'link', label: 'track.attach', enabled: () => Boolean(flatVideo()) && clips().filter(isVisual).length > 1, run: () => track('attach') },
    'track:reframe': { icon: 'followFrame', label: 'track.reframe', enabled: has(flatVideo), run: () => track('reframe') },
    autoReframe: { icon: 'reframe', label: 'reframe.title', enabled: has(flatVideo), run: autoReframe },
    detectScenes: { icon: 'sceneSplit', label: 'scenes.title', enabled: has(video), run: detectScenes },
    beatMarkers: { icon: 'beat', label: 'beats.find', enabled: has(musicClip), run: beatMarkers },
    beatCuts: { icon: 'beatCut', label: 'beats.toBeats', enabled: () => clips().some(isVisual) && app.project().markers.length > 0, run: beatCuts },
    splitAtMarkers: { icon: 'splitMarker', label: 'beats.atMarkers', enabled: () => clips().length > 0 && app.project().markers.length > 0, run: splitAtMarkers },
    blade: { icon: 'blade', label: 'blade.title', key: 'B', enabled: has(app.project), checked: () => extra.blade(), run: () => extra.setBlade(!extra.blade()) },
    copyStyle: { icon: 'copyStyle', label: 'style.copy', key: 'Ctrl+Alt+C', enabled: has(primary), run: copyLook },
    pasteStyle: { icon: 'pasteStyle', label: 'style.paste', key: 'Ctrl+Alt+V', enabled: () => Boolean(style?.look) && clips().some(isVisual), run: () => pasteLook('look') },
    pasteSound: { icon: 'pasteSound', label: 'style.pasteSound', enabled: () => Boolean(style?.sound) && clips().some((c) => c.type === 'audio' || c.type === 'video'), run: () => pasteLook('sound') },
    importLut: { icon: 'lutFile', label: 'lut.import', enabled: has(app.project), run: importLut },
    saveBlock: { icon: 'saveBlock', label: 'blocks.save', enabled: has(primary), run: saveBlock },
  };
  return { commands, makePlayable, addBlock, removeBlock, importLut, repair, addArea, sourceOfMedia, converted };
}

/** The menus these commands sit in. */
export const CLIP_SUBMENUS = {
  repair: { icon: 'restorePhoto', items: ['stabilize', 'denoiseVideo', 'deinterlace', 'smoothSlow', '-', 'removeLogo', 'cutBars', 'autoColour', 'aiEnhance'] },
  track: { icon: 'trackMotion', items: ['track:blur', 'track:pixelate', 'track:spotlight', 'track:magnify', '-', 'track:text', 'track:arrow', 'track:attach', '-', 'track:reframe', 'autoReframe'] },
  areas: { icon: 'regionSelect', items: ['area:blur', 'area:pixelate', 'area:spotlight', 'area:magnify'] },
  beats: { icon: 'metronome', items: ['beatMarkers', 'beatCuts', 'splitAtMarkers', '-', 'detectScenes'] },
  style: { icon: 'styleMenu', items: ['copyStyle', 'pasteStyle', 'pasteSound'] },
};
