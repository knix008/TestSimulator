// The presentation as a film: transitions, animations, clips, narration and sounds, drawn picture by picture
// on a clock of its own (so a slow computer gives the same film), then written as .mp4, .webm or .gif.
import { slideHtml, fitText, prepareShapes } from './render.js';
import { behind } from './look.js';
import { SlidePlayer, playLength } from './player.js';
import { clearTransition, drawTransition, moveTransition, settle, sortOf } from './transitions.js';
import { morphSlides } from './morph.js';
import { nodeImage, imageCanvas } from './picture.js';
import { clipLength } from './sounds.js';
import { GifMaker, mp4, opusHead, webm } from './muxer.js';
import { smaller } from './pixels.js';

const RATE = 48000;
const clone = (v) => JSON.parse(JSON.stringify(v));
const each = (list, fn) => { for (const el of list ?? []) { fn(el); each(el.children, fn); } };
const wait = (target, name, ms) => new Promise((resolve) => { const done = () => { clearTimeout(timer); target.removeEventListener(name, done); resolve(); }; const timer = setTimeout(done, ms); target.addEventListener(name, done); });

/** Big pictures made as fine as the film shows them (each frame carries them). */
async function lighter(pres, width) {
  const copy = clone(pres); const jobs = [];
  const ppi = (width / pres.width) * 72;
  for (const s of copy.slides) each(s.elements, (el) => { if (el.type === 'image' && el.src?.startsWith('data:image/') && el.src.length > 150000 && !el.src.startsWith('data:image/svg')) jobs.push(el); });
  for (const el of jobs) { const r = await smaller(el, { ppi, cut: false, quality: 0.92 }); if (r) el.src = r.src; }
  return copy;
}

/**
 * Draws the film: calls draw(canvas, seconds) for every changed picture and gives { seconds, sounds }.
 * opts: width, fps, seconds (for a slide without timings), useTimings, animations, slides (indexes), signal, onProgress(0 … 1).
 */
export async function play(presentation, { width = 1280, fps = 30, seconds = 5, useTimings = true, animations = true, slides = null, signal = null, onProgress = null } = {}, draw) {
  const pres = await lighter(presentation, width);
  await prepareShapes(pres);
  const height = Math.max(2, Math.round((width * pres.height) / pres.width / 2) * 2);
  const list = pres.slides.map((s, i) => ({ s, i })).filter(({ s, i }) => (slides ? slides.includes(i) : !s.hidden));
  const stage = document.createElement('div');
  stage.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px;overflow:hidden;background:#000`;
  document.body.append(stage);
  const sounds = []; let t = 0; let prev = null;
  const out = document.createElement('canvas'); out.width = width; out.height = height;
  const g = out.getContext('2d', { willReadFrequently: true });
  const stop = () => { if (signal?.aborted) throw new DOMException('stopped', 'AbortError'); };
  const raster = async (node) => { stop(); const img = await nodeImage(node, width, height); g.fillStyle = '#000'; g.fillRect(0, 0, width, height); try { g.drawImage(img, 0, 0, width, height); } catch { /* an empty picture */ } };
  try {
    for (const [at, { s, i }] of list.entries()) {
      stop();
      const div = document.createElement('div');
      div.className = 'show-slide'; div.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px`;
      div.innerHTML = slideHtml(pres, s, width, { play: true, number: i + 1, mediaControls: false });
      stage.append(div); fitText(div);
      const node = div.querySelector('.sp-slide');
      // Clips: their pictures are fetched at each moment, their sound is mixed afterwards.
      const clips = new Map();
      each(s.elements, (el) => {
        const tag = el.type === 'media' ? div.querySelector(`.sp-el[data-id="${CSS.escape(el.id ?? '')}"] .sp-clip`) : null;
        if (tag) clips.set(el.id, { el, m: el.media ?? {}, tag, from: null, offset: el.media?.trimStart ?? 0, length: 0 });
      });
      for (const c of clips.values()) {
        const kind = c.m.kind === 'audio' ? 'audio' : 'video';
        const whole = c.m.duration > 0 ? c.m.duration : await clipLength(c.el.src, kind);
        c.length = Math.max(0, (c.m.trimEnd > 0 ? c.m.trimEnd : whole) - c.offset);
        if (kind === 'video') { c.tag.preload = 'auto'; if (c.tag.readyState < 2) { c.tag.load?.(); await wait(c.tag, 'loadeddata', 4000); } }
      }
      let now = 0;
      const startClip = (c) => { if (c.from !== null) return; c.from = now; c.sound = { src: c.el.src, at: t + now, offset: c.offset, length: c.length, loop: Boolean(c.m.loop), volume: c.m.volume ?? 1, fadeIn: c.m.fadeIn ?? 0, fadeOut: c.m.fadeOut ?? 0 }; sounds.push(c.sound); };
      const stopClip = (c) => { if (c.from === null) return; c.sound.length = Math.min(c.sound.loop ? Infinity : c.sound.length, t + now - c.sound.at); c.sound.until = t + now; c.from = null; };
      const player = new SlidePlayer(node, pres, s, {
        external: true, clock: () => now * 1000, still: !animations, theme: behind(pres, s).theme,
        onSound: (x) => { if (x?.src) sounds.push({ src: x.src, at: t + now, offset: 0, length: 0, loop: false, volume: 1, one: true }); },
        onMedia: (id, what) => { const c = clips.get(id); if (!c) return; if (what === 'stop' || (what === 'pause' && c.from !== null)) stopClip(c); else startClip(c); },
      });
      const tr = animations ? settle(s.transition, i) : null; const sort = tr && tr.type !== 'none' ? sortOf(tr) : '';
      if (tr?.sound?.src) sounds.push({ src: tr.sound.src, at: t, offset: 0, length: 0, loop: false, volume: 1, one: true });
      if (prev && sort) {
        const length = tr.duration ?? (sort === 'morph' ? 2 : 0.7); const n = Math.max(1, Math.round(length * fps));
        const pics = sort === 'draw' ? [] : null;
        if (pics) { for (const x of [prev.div, div]) { stop(); pics.push(imageCanvas(await nodeImage(x.querySelector('.sp-slide'), width, height), width, height)); } }
        const morph = sort === 'morph' ? morphSlides(prev.div, div, prev.s, s, tr.option) : null;
        for (let k = 0; k < n; k += 1) {
          const p = k / n;
          if (pics) { stop(); g.globalAlpha = 1; g.setTransform(1, 0, 0, 1, 0, 0); drawTransition(g, pics[0], pics[1], p, width, height, tr); } else { if (morph) morph.at(p); else moveTransition(tr, p, prev.div, div, width, height); await raster(stage); }
          await draw(out, t + k / fps);
        }
        if (morph) { morph.at(1); morph.done(); } else if (!pics) clearTransition(prev.div, div);
        t += n / fps;
      }
      if (prev) { prev.player.stop(); prev.div.remove(); }
      prev = { div, s, player };
      // The slide itself: its clips and first animations start, the others follow one after another.
      for (const c of clips.values()) if (c.m.autoplay) startClip(c);
      player.auto();
      const own = useTimings && s.transition?.advanceAfter > 0 ? s.transition.advanceAfter : 0;
      let length = own || seconds;
      for (const c of clips.values()) if (c.m.autoplay && !c.m.loop) length = Math.max(length, c.length);
      const left = player.steps - player.at; const gap = left > 0 ? Math.max(0.3, (length - playLength(s)) / (left + 1)) : 0;
      let quiet = now; let first = true;
      for (;;) {
        stop();
        const moving = player.running.length > 0;
        player.frame(now * 1000);
        for (const c of clips.values()) if (c.from !== null && !c.m.loop && now - c.from >= c.length) { c.from = null; first = true; }
        const films = [...clips.values()].filter((c) => c.from !== null && c.m.kind !== 'audio');
        for (const c of films) { const want = c.offset + (c.m.loop && c.length > 0 ? (now - c.from) % c.length : now - c.from); if (Math.abs(c.tag.currentTime - want) > 0.001) { const seeked = wait(c.tag, 'seeked', 1500); c.tag.currentTime = Math.max(0.001, want); await seeked; } }
        if (first || moving || films.length) { await raster(node); await draw(out, t + now); first = false; }
        if (player.busy) quiet = now;
        else if (!player.done) { if (now >= quiet + gap) { player.next(); quiet = now; first = true; continue; } } else if (now >= length - 1e-6 && now >= quiet) break;
        if (player.running.length || films.length) now += 1 / fps;
        else { const next = player.done ? length : quiet + gap; now = Math.max(now + 1 / fps, Math.min(next, ...[...clips.values()].filter((c) => c.from !== null && !c.m.loop).map((c) => c.from + c.length).filter((v) => v > now))); if (player.done && now > length) now = length; }
        onProgress?.(Math.min(0.97, (at + Math.min(1, now / length)) / list.length));
      }
      for (const c of clips.values()) if (c.from !== null) stopClip(c);
      t += now;
    }
  } finally { prev?.player.stop(); stage.remove(); }
  return { seconds: Math.max(0.1, t), sounds, width, height };
}

/** The film's sound: every clip where it starts, as one buffer (null for a silent film). */
export async function mix(sounds, seconds) {
  const list = sounds.filter((s) => s.src);
  if (!list.length || typeof OfflineAudioContext === 'undefined') return null;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  let any = false; const decoded = new Map();
  for (const s of list) {
    let buffer = decoded.get(s.src);
    if (buffer === undefined) { try { buffer = await ctx.decodeAudioData(await (await fetch(s.src)).arrayBuffer()); } catch { buffer = null; } decoded.set(s.src, buffer); }
    if (!buffer) continue; // a clip without sound
    any = true;
    const node = ctx.createBufferSource(); node.buffer = buffer;
    const gain = ctx.createGain(); node.connect(gain).connect(ctx.destination);
    const length = s.one ? buffer.duration : s.loop ? (s.until ?? seconds) - s.at : Math.min(s.length || buffer.duration, buffer.duration - s.offset);
    const loud = Math.max(0, Math.min(1, s.volume ?? 1)); const end = s.at + Math.max(0.01, length);
    gain.gain.setValueAtTime(s.fadeIn > 0 ? 0 : loud, s.at);
    if (s.fadeIn > 0) gain.gain.linearRampToValueAtTime(loud, Math.min(end, s.at + s.fadeIn));
    if (s.fadeOut > 0) { gain.gain.setValueAtTime(loud, Math.max(s.at, end - s.fadeOut)); gain.gain.linearRampToValueAtTime(0, end); }
    if (s.loop) { node.loop = true; node.loopStart = s.offset; node.loopEnd = s.offset + (s.length || buffer.duration); }
    node.start(s.at, s.offset); node.stop(end);
  }
  return any ? ctx.startRendering() : null;
}

const VIDEO = { mp4: [['avc1.640033', 'avc'], ['avc1.4d0033', 'avc'], ['avc1.640028', 'avc'], ['avc1.42e028', 'avc'], ['avc1.42001f', 'avc']], webm: [['vp09.00.51.08', 'vp9'], ['vp8', 'vp8'], ['av01.0.12M.08', 'av1']] };
/** Which of mp4 and webm this computer can write at a size: { mp4: config, webm: config }. */
export async function formats(width = 1280, height = 720, fps = 30) {
  const found = {};
  if (typeof VideoEncoder === 'undefined') return found;
  for (const [kind, list] of Object.entries(VIDEO)) for (const [codec, name] of list) {
    const config = { codec, width, height, framerate: fps, bitrate: Math.round(Math.max(1.5e6, width * height * fps * 0.11)), latencyMode: 'quality', ...(kind === 'mp4' ? { avc: { format: 'avc' } } : {}) };
    if (await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false)) { found[kind] = { config, name }; break; }
  }
  return found;
}

async function encodeSound(buffer, kind) {
  if (!buffer || typeof AudioEncoder === 'undefined') return null;
  for (const codec of kind === 'mp4' ? ['mp4a.40.2', 'opus'] : ['opus']) {
    const config = { codec, sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 };
    if (!await AudioEncoder.isConfigSupported(config).then((r) => r.supported, () => false)) continue;
    const chunks = []; let description = null; let failed = null;
    const enc = new AudioEncoder({ output: (c, meta) => { const data = new Uint8Array(c.byteLength); c.copyTo(data); chunks.push({ data, time: c.timestamp, duration: c.duration, key: true }); if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description.slice?.(0) ?? meta.decoderConfig.description); }, error: (e) => { failed = e; } });
    enc.configure(config);
    const [l, r] = [buffer.getChannelData(0), buffer.getChannelData(1)];
    for (let i = 0; i < buffer.length; i += RATE / 10) {
      const n = Math.min(RATE / 10, buffer.length - i); const data = new Float32Array(n * 2); data.set(l.subarray(i, i + n)); data.set(r.subarray(i, i + n), n);
      const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / RATE) * 1e6), data });
      enc.encode(a); a.close();
      if (enc.encodeQueueSize > 40) await wait(enc, 'dequeue', 1000);
    }
    await enc.flush().catch((e) => { failed = e; }); if (enc.state !== 'closed') enc.close();
    if (failed || !chunks.length || (codec !== 'opus' && !description)) continue;
    return { kind: codec === 'opus' ? 'opus' : 'aac', rate: RATE, channels: 2, config: description, head: description?.length >= 19 ? description : opusHead(RATE, 2), chunks };
  }
  return null;
}

/** The whole film as a Blob; opts as `play`, and format: 'mp4' | 'webm' | 'gif', sound (false: silent). Null: cannot be made here. */
export async function makeMovie(pres, opts = {}) {
  const { format = 'mp4', width = 1280, fps = 30, sound = true, onProgress = null } = opts;
  const height = Math.max(2, Math.round((width * pres.height) / pres.width / 2) * 2);
  if (format === 'gif') {
    const gif = new GifMaker(width, height); let last = null;
    const done = await play(pres, { ...opts, width }, async (canvas, at) => {
      const px = canvas.getContext('2d').getImageData(0, 0, width, height).data;
      if (last) gif.add(last.px, at - last.at);
      last = { px, at };
    });
    if (last) gif.add(last.px, done.seconds - last.at);
    onProgress?.(1);
    return new Blob([gif.end()], { type: 'image/gif' });
  }
  const found = (await formats(width, height, fps))[format];
  if (!found) return null;
  const chunks = []; let description = null; let failed = null; let key = -10;
  const enc = new VideoEncoder({ output: (c, meta) => { const data = new Uint8Array(c.byteLength); c.copyTo(data); chunks.push({ data, time: c.timestamp, duration: c.duration ?? 0, key: c.type === 'key' }); if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description.slice?.(0) ?? meta.decoderConfig.description); }, error: (e) => { failed = e; } });
  enc.configure(found.config);
  let lastAt = -1;
  const put = async (canvas, at) => {
    if (failed) throw failed;
    const frame = new VideoFrame(canvas, { timestamp: Math.round(at * 1e6) });
    enc.encode(frame, { keyFrame: at - key >= 4 }); if (at - key >= 4) key = at;
    frame.close(); lastAt = at;
    if (enc.encodeQueueSize > 6) await wait(enc, 'dequeue', 5000);
  };
  let canvas = null;
  try {
    const done = await play(pres, opts, async (c, at) => {
      // A still picture is written again every two seconds, so players can jump into it.
      while (canvas && at - lastAt > 2.5) await put(canvas, lastAt + 2);
      if (at <= lastAt) return;
      await put(c, at);
      canvas = c;
    });
    while (canvas && done.seconds - lastAt > 2.5) await put(canvas, lastAt + 2);
    await enc.flush();
    if (failed) throw failed;
    const audio = sound ? await encodeSound(await mix(done.sounds, done.seconds), format) : null;
    onProgress?.(1);
    const bytes = format === 'mp4' ? mp4({ width, height, avcC: description, chunks }, audio, done.seconds) : webm({ codec: found.name, width, height, chunks }, audio, done.seconds);
    const blob = new Blob([bytes], { type: `video/${format}` });
    blob.info = { seconds: done.seconds, pictures: chunks.length, sound: audio?.kind ?? '', codec: found.config.codec };
    return blob;
  } finally { if (enc.state !== 'closed') enc.close(); }
}
