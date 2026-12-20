// Where the pictures of strips come from: movies to the exact frame (or their proxies), images, text, other scenes and movie clips. The sequencer asks for
// them in one go; what is not decoded yet is fetched and asked for again, so that a finished frame never has a picture of another moment in it.
import { compositeFrame } from '../core/sequencer.js';
import { sequenceHasScene } from '../core/stripcomp.js';
import { deserialize, getObject, serialize, setFrame } from '../core/doc.js';
import { SCENE_FIELDS, ensureScenes } from '../core/scenes.js';
import { clipCamera, distortImage, isDistorted } from '../core/lensdist.js';
import { moveImage, stabilizationAt, stabilizationPath } from '../core/tracktools.js';
import { getFont, parseFont, registerFont } from '../core/ttf.js';
import { onMissingLetter, paintText, setLetterPainter, setTextFallback } from '../core/striptext.js';
import { codedLength, codedMoment, defaultProxy, pickProxy, pictureTimes, proxyPath, proxySize, proxySource, readAVI } from '../core/stripproxy.js';
import { muxAVI } from '../core/videofile.js';
import { isTauri, listFonts, readFont } from '../platform/native.js';
import { proxyFolder, readProxy, writeProxy } from '../platform/proxies.js';
import { loadVolumeFrames } from '../platform/volumes.js';
import { clipFrame, heldClipFrame, loadCompositorFrames } from './clipframes.js';
import { decodeImages, renderPath, renderRealtime, startRealtime } from './render.js';

/** A separate document holding just one scene, so it can be rendered without touching the current one. */
export function sceneDocument(doc, sceneId) {
  ensureScenes(doc);
  const copy = deserialize(serialize(doc));
  const target = copy.scenes.find((s) => s.id === sceneId);
  if (target?.state) Object.assign(copy, target.state);
  for (const key of SCENE_FIELDS) if (copy[key] === undefined) copy[key] = doc[key];
  return copy;
}

const FALLBACKS = ['Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', 'Noto Sans CJK KR', 'Noto Sans KR', 'NanumGothic', 'Noto Sans CJK JP'];
const bytesOf = async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer());

// Letters of fonts whose files are out of reach are drawn by the browser.
const pen = () => document.createElement('canvas').getContext('2d', { willReadFrequently: true });
let measure = null;
const inFont = (g, size, family) => { g.font = `${size}px ${family === 'sans-serif' ? family : `${JSON.stringify(family)}, sans-serif`}`; return g; };
const letterPainter = {
  metrics(family) { const m = inFont(measure ??= pen(), 1000, family).measureText('Hg'); return { ascent: m.fontBoundingBoxAscent, descent: -m.fontBoundingBoxDescent }; },
  advance: (code, family) => inFont(measure ??= pen(), 1000, family).measureText(String.fromCodePoint(code)).width,
  cover(glyphs, size, w, h, { lean, bold }) {
    const g = pen();
    Object.assign(g.canvas, { width: w, height: h });
    const steps = bold ? Math.max(1, Math.ceil(bold * size)) : 0;
    for (const q of glyphs) for (let i = 0; i <= steps; i++) { g.setTransform(1, 0, -lean, 1, q.x + (steps ? (bold * size * i) / steps : 0), q.y); inFont(g, size, q.face.family).fillText(String.fromCodePoint(q.code), 0, 0); }
    const { data } = g.getImageData(0, 0, w, h);
    return Float32Array.from({ length: w * h }, (_, i) => data[i * 4 + 3] / 255);
  },
};
/** Reads an installed font's file, where that can be done without asking. */
const loadFont = async (family) => { if (getFont(family) || !isTauri) return; const file = await readFont(family); if (file) registerFont(family, parseFont(file.bytes, file.index)); };

/** Keeps the last things made, up to a number of them. */
function shelf(room) {
  const held = new Map();
  return { get(key) { const v = held.get(key); if (v !== undefined) { held.delete(key); held.set(key, v); } return v; }, set(key, v) { held.set(key, v); if (held.size > room) held.delete(held.keys().next().value); return v; }, clear() { held.clear(); } };
}

/** The way text of older documents is drawn. */
function oldText(strip, width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  g.font = `600 ${Math.max(6, Math.round(height * (strip.size ?? 0.1)))}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = `rgb(${strip.color.map((x) => Math.round(x * 255)).join(',')})`;
  g.fillText(strip.text ?? '', width / 2, height / 2);
  return { width, height, rgba: g.getImageData(0, 0, width, height).data };
}

// When the pictures of each clip are shown, by clip: a promise, then what it gave.
const indexes = new Map();
export function clipIndex(clip) {
  if (clip.kind === 'IMAGES' || !clip.dataUrl) return { value: null };
  let entry = indexes.get(clip.id);
  if (!entry) {
    entry = { value: undefined };
    entry.ready = bytesOf(clip.dataUrl).then(pictureTimes).catch(() => null).then((v) => { entry.value = v; return v; });
    indexes.set(clip.id, entry);
  }
  return entry;
}

export function createStripFrames(app) {
  const small = shelf(120);
  const texts = shelf(40);
  const scenes = shelf(24);
  const videos = new Map();
  const proxies = new Map(); // folder/path → { pictures … } | null | promise
  const fonts = new Set();
  const last = new Map(); // strip id → the picture it showed last, for while the next one is on its way
  const wants = new Map();
  const failed = new Set();
  let gather = null;
  let serial = 0;
  let seen = null;
  let folder = null;
  let folderFor = null;

  /** Goes up whenever something else than the frame changed. */
  const changes = () => {
    const now = [app.doc, app.doc._rev, app.doc.frame];
    if (!seen || seen[0] !== now[0] || (seen[1] !== now[1] && seen[2] === now[2])) serial++;
    seen = now;
    return serial;
  };
  /** Something that takes time: what it gave, or undefined now and a word when it is there. */
  const later = (key, make) => {
    if (failed.has(key)) return null;
    let want = wants.get(key);
    if (!want) {
      want = {};
      want.promise = make().catch((error) => { console.warn(error); failed.add(key); return null; }).then((v) => { want.value = v ?? null; want.done = true; app.requestFrame(); for (const f of listeners) f(); });
      wants.set(key, want);
    }
    if (want.done) { wants.delete(key); return want.value; }
    gather?.push(want.promise);
    return undefined;
  };
  const listeners = new Set();

  /** A movie's picture at a moment, with a reader of its own so that it does not get in the way of the clip editor's. */
  async function pictureAt(clip, time) {
    let entry = videos.get(clip.id);
    if (!entry) {
      const video = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', src: clip.dataUrl });
      entry = { video, turn: new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error('This video cannot be read')); }) };
      videos.set(clip.id, entry);
    }
    const mine = entry.turn.then(async () => {
      const { video } = entry;
      if (Math.abs(video.currentTime - time) > 1e-4) await new Promise((resolve, reject) => { video.onseeked = resolve; video.onerror = () => reject(new Error('This video cannot be read')); video.currentTime = Math.min(time, Math.max(0, video.duration - 1e-3)); });
      const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
      const g = canvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, 0, 0);
      return { width: canvas.width, height: canvas.height, rgba: g.getImageData(0, 0, canvas.width, canvas.height).data };
    });
    entry.turn = mine.catch(() => {});
    return mine;
  }

  const lengthOf = (clip) => (clip.kind === 'IMAGES' ? clip.frames.length : clip.length ?? Infinity);
  /** The whole picture of a clip's frame, by the strip's time code: there already, or undefined and on its way. */
  function rawFrame(strip, clip, n) {
    const code = strip.proxy?.timecode ?? 'NONE';
    if (code !== 'NONE' && clip.kind !== 'IMAGES') {
      const index = clipIndex(clip);
      if (index.value === undefined) { later(`index|${clip.id}`, () => index.ready); return undefined; }
      if (index.value) {
        const key = `coded|${clip.id}|${code}|${n}`;
        const at = Math.max(0, Math.min(codedLength(index.value, code, clip.fps || 24, 1) - 1, n));
        const held = small.get(key);
        if (held) return held;
        const pic = later(key, () => pictureAt(clip, codedMoment(index.value, code, clip.fps || 24, at)));
        return pic ? small.set(key, pic) : pic;
      }
    }
    const at = Math.max(0, Math.min(lengthOf(clip) - 1, n));
    const whole = clip.length || clip.kind === 'IMAGES' ? clip : { ...clip, length: Infinity };
    const held = heldClipFrame(whole, at);
    if (held) return held;
    const pic = later(`clip|${clip.id}|${at}|${clip.dataUrl?.length ?? 0}`, () => clipFrame(whole, at));
    return pic === undefined ? undefined : pic ?? null;
  }

  // ─────────────── proxies
  const storage = () => app.doc.sequence?.proxyStorage ?? 'PROJECT';
  const projectOf = () => ({ path: app.projectPath, name: app.projectName });
  const folderOf = (strip) => {
    const chosen = storage() === 'PER_STRIP' ? strip.proxy?.folder ?? '' : app.doc.sequence?.proxyFolder ?? '';
    const key = `${app.projectPath}|${app.projectName}|${chosen}`;
    if (folderFor !== key) { folderFor = key; folder = null; proxies.clear(); proxyFolder(projectOf(), chosen).then((f) => { if (folderFor === key) { folder = f; app.requestFrame(); for (const g of listeners) g(); } }).catch((error) => app.status(error.message, true)); }
    return folder;
  };
  const sourceOf = (strip) => {
    if (strip.type === 'IMAGE') { const i = app.doc.images.find((x) => x.id === strip.image); return i && { name: i.name, length: 1, fps: 24 }; }
    const c = app.doc.clips?.find((x) => x.id === strip.clip);
    return c && { name: c.name, clip: c, length: lengthOf(c), fps: c.fps || 24 };
  };
  /** A proxy file opened: undefined while it is read, null when there is none. */
  function proxyOf(strip, size) {
    const at = folderOf(strip);
    const source = sourceOf(strip);
    if (!at || !source) return at ? null : undefined;
    const path = proxyPath(strip, source.name, size, storage());
    const key = `${at}/${path}`;
    if (!proxies.has(key)) {
      const wait = readProxy(at, path).then((bytes) => (bytes ? readAVI(bytes) : null)).catch(() => null).then((v) => { proxies.set(key, v); app.requestFrame(); for (const f of listeners) f(); return v; });
      proxies.set(key, wait);
    }
    const v = proxies.get(key);
    return v instanceof Promise ? undefined : v;
  }
  /** Which sizes a strip has proxies of. */
  const builtSizes = (strip) => [25, 50, 75, 100].filter((size) => proxyOf(strip, size));
  function proxyFrame(strip, n, wanted) {
    if (!proxySource(strip) || strip.useProxy === false) return null;
    const size = pickProxy(builtSizes(strip), wanted);
    if (!size) return null;
    const file = proxyOf(strip, size);
    const at = Math.max(0, Math.min(file.pictures.length - 1, n));
    const key = `proxy|${proxySource(strip)}|${size}|${at}|${file.pictures[at]?.length}`;
    const held = small.get(key);
    if (held) return held;
    if (!file.pictures[at]) return null;
    const pic = later(key, async () => {
      const bitmap = await createImageBitmap(new Blob([file.pictures[at]], { type: 'image/jpeg' }));
      const c = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bitmap, 0, 0);
      bitmap.close();
      const whole = strip.type === 'IMAGE' ? app.imageCache()[strip.image] : sourceOf(strip)?.clip;
      return { width: c.width, height: c.height, full: [whole?.width || Math.round((c.width * 100) / size), whole?.height || Math.round((c.height * 100) / size)], rgba: g.getImageData(0, 0, c.width, c.height).data };
    });
    return pic ? small.set(key, pic) : pic;
  }
  /** Makes the proxies a strip asks for, one picture after another, giving way to everything else in between. Returns how many files were written. */
  async function buildProxy(strip, { overwrite = null, onProgress = () => {}, isCancelled = () => false } = {}) {
    const wish = { ...defaultProxy(), ...strip.proxy };
    const source = sourceOf(strip);
    if (!source || !proxySource(strip)) return 0;
    const at = await proxyFolder(projectOf(), storage() === 'PER_STRIP' ? wish.folder : app.doc.sequence?.proxyFolder ?? '');
    const sizes = [];
    for (const size of wish.sizes) if ((overwrite ?? wish.overwrite) || !(await readProxy(at, proxyPath(strip, source.name, size, storage())))) sizes.push(size);
    if (!sizes.length) return 0;
    let length = source.length;
    if (source.clip && wish.timecode !== 'NONE') length = codedLength(await clipIndex(source.clip).ready ?? null, wish.timecode, source.fps, length);
    const files = sizes.map(() => []);
    const canvas = document.createElement('canvas');
    for (let n = 0; n < length; n++) {
      if (isCancelled()) return 0;
      let pic;
      if (source.clip) { for (;;) { gather = null; pic = rawFrame({ ...strip, proxy: wish }, source.clip, n); if (pic !== undefined) break; await Promise.all([...wants.values()].map((w) => w.promise)); } } else pic = app.imageCache()[strip.image];
      if (!pic) throw new Error('A picture of the strip cannot be read');
      const whole = Object.assign(document.createElement('canvas'), { width: pic.width, height: pic.height });
      whole.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pic.rgba), pic.width, pic.height), 0, 0);
      for (const [i, size] of sizes.entries()) {
        [canvas.width, canvas.height] = proxySize(pic.width, pic.height, size);
        const g = canvas.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(whole, 0, 0, canvas.width, canvas.height);
        files[i].push(new Uint8Array(await (await new Promise((r) => { canvas.toBlob(r, 'image/jpeg', wish.quality / 100); })).arrayBuffer()));
      }
      onProgress((n + 1) / length);
      await new Promise((r) => { setTimeout(r); });
    }
    const first = source.clip ?? app.imageCache()[strip.image];
    for (const [i, size] of sizes.entries()) {
      const [w, h] = proxySize(first.width || 16, first.height || 16, size);
      const path = proxyPath(strip, source.name, size, storage());
      await writeProxy(at, path, muxAVI({ pictures: files[i], width: w, height: h, fps: source.fps }));
      proxies.delete(`${at}/${path}`);
    }
    small.clear();
    return sizes.length;
  }

  // ─────────────── text
  setLetterPainter(letterPainter);
  let fallbackTried = false;
  onMissingLetter(() => {
    if (fallbackTried) return;
    fallbackTried = true;
    later('font|fallback', async () => {
      const names = await listFonts();
      const family = FALLBACKS.find((n) => names.includes(n));
      if (!family) return null;
      await loadFont(family);
      if (getFont(family)) { setTextFallback(family); texts.clear(); }
      return family;
    });
  });
  function textFrame(strip, width, height, more) {
    if (strip.v !== 2 || strip.plain) { const key = `old|${strip.text}|${strip.size}|${strip.color}|${width}|${height}`; return texts.get(key) ?? texts.set(key, oldText(strip, width, height)); }
    if (strip.font && !getFont(strip.font) && !fonts.has(strip.font)) {
      const family = strip.font;
      later(`font|${family}`, async () => { await loadFont(family).finally(() => fonts.add(family)); texts.clear(); });
    }
    const { start, length, channel, sel, name, x, y, opacity, anim, modifiers, ...look } = strip;
    void [start, length, channel, sel, name, x, y, opacity, anim, modifiers];
    const key = JSON.stringify([look, width, height, more, Boolean(getFont(strip.font ?? ''))]);
    const held = texts.get(key);
    if (held) return held;
    const pic = { width, height, rgba: paintText(strip, width, height, 1 / more).rgba };
    // A letter that is waited for is drawn again once its font is there.
    return wants.has('font|fallback') ? pic : texts.set(key, pic);
  }

  // ─────────────── scenes
  const sceneDocs = new Map();
  /** A copy of a scene to move about in; the same one for as long as nothing but the frame changes. */
  function sceneCopy(id) {
    const now = changes();
    const held = sceneDocs.get(id);
    if (held && held.doc === app.doc && (held.serial === now || app.playing)) return held.copy;
    const copy = id ? sceneDocument(app.doc, id) : deserialize(serialize(app.doc));
    sceneDocs.set(id, { doc: app.doc, serial: now, copy });
    return copy;
  }
  function sceneFrame(strip, frame, width, height, options, depth) {
    const modern = strip.v === 2;
    const copy = sceneCopy(strip.scene);
    const at = modern ? (copy.frameStart ?? 1) + frame : strip.start + frame;
    if (modern && strip.sceneInput === 'SEQUENCER') {
      if (depth > 4 || !copy.sequence) return null;
      const rgba = compositeFrame(copy.sequence, at, width, height, provider({ ...options, full: null }, depth + 1), true, { full: [Math.round((copy.render.width * copy.render.percent) / 100), Math.round((copy.render.height * copy.render.percent) / 100)], masks: copy.masks, clips: copy.clips });
      return { width, height, rgba };
    }
    // The picture a Scene strip gives is as large as the scene's own render.
    const [fw, fh] = modern ? [(copy.render.width * copy.render.percent) / 100, (copy.render.height * copy.render.percent) / 100].map((x) => Math.max(1, Math.round(x))) : [width, height];
    const k = modern && !options.final ? Math.min(1, width / (options.full?.[0] ?? width)) : 1;
    const [w, h] = [fw, fh].map((x) => Math.max(2, Math.round(x * k)));
    const engine = modern && options.final ? copy.render.engine : 'REALTIME';
    const key = `${strip.scene}|${at}|${serial}|${w}|${h}|${strip.camera ?? ''}|${engine}`;
    const held = scenes.get(key);
    if (held !== undefined) return held;
    const prepare = () => {
      if (modern) setFrame(copy, at); else copy.frame = at;
      copy.render = { ...copy.render, width: w, height: h, percent: 100, engine, ...(options.final && modern ? {} : { freestyle: { enabled: false } }) };
      if (!(options.final && modern)) copy.compositorEnabled = false;
      const camera = modern && strip.camera && getObject(copy, strip.camera) ? strip.camera : copy.activeCamera;
      return Object.assign(Object.create(Object.getPrototypeOf(copy)), copy, { activeCamera: camera });
    };
    const keep = (r) => scenes.set(key, r && { width: r.width, height: r.height, rgba: r.display, full: [fw, fh] });
    if (options.final && modern) {
      const pic = later(`scene|${key}`, async () => {
        const doc = prepare();
        if (!getObject(doc, doc.activeCamera)) return null;
        await loadCompositorFrames(doc);
        await loadVolumeFrames(doc);
        return engine === 'REALTIME' ? startRealtime(doc, app.imageCache()).promise : renderPath(doc, app.imageCache()).promise;
      });
      return pic === undefined ? undefined : keep(pic);
    }
    const doc = prepare();
    return keep(getObject(doc, doc.activeCamera) ? renderRealtime(doc, app.imageCache?.() ?? {}) : null);
  }

  // ─────────────── movie clips as the clip editor has them
  const paths = new Map();
  function clipStripFrame(strip, n) {
    const clip = app.doc.clips?.find((c) => c.id === strip.clip);
    const raw = clip && rawFrame(strip, clip, n);
    if (!raw || (!strip.undistort && !strip.stabilize)) return raw;
    const key = `clipstrip|${clip.id}|${n}|${strip.undistort}|${strip.stabilize}|${changes()}`;
    const held = small.get(key);
    if (held) return held;
    let image = { width: raw.width, height: raw.height, data: raw.rgba };
    const camera = clipCamera(clip);
    if (strip.undistort && isDistorted(camera)) image = distortImage(image, camera, 'UNDISTORT', clip);
    if (strip.stabilize) {
      let path = paths.get(clip.id);
      if (path?.serial !== serial) paths.set(clip.id, path = { serial, path: stabilizationPath(clip) });
      if (path.path.size) image = moveImage(image, stabilizationAt(clip, n, path.path).matrix);
    }
    return small.set(key, { width: image.width, height: image.height, rgba: image.data });
  }

  /** `options`: proxy (the size wanted, for a preview only), final, full, hold (show the last picture while the next is decoded). */
  function provider(options = {}, depth = 0) {
    return (strip, frame, width, height) => {
      let pic;
      if (strip.type === 'TEXT') return textFrame(strip, width, height, (options.full?.[0] ?? width) / width);
      if (strip.type === 'IMAGE') {
        pic = options.proxy && !options.final ? proxyFrame(strip, 0, options.proxy) : null;
        if (!pic) {
          const e = app.imageCache?.()[strip.image];
          pic = e ? { width: e.width, height: e.height, rgba: e.rgba } : null;
          // An image of the document that is not read yet is on its way, not missing.
          if (!e && app.doc.images.some((i) => i.id === strip.image && i.dataUrl)) { later(`image|${strip.image}`, async () => { app.images = await decodeImages(app.doc, app.images); if (!app.images[strip.image]) failed.add(`image|${strip.image}`); }); pic = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) }; } else if (pic) last.set(strip.id, pic);
        }
        return pic;
      }
      if (strip.type === 'MOVIE') {
        const clip = app.doc.clips?.find((c) => c.id === strip.clip);
        if (!clip || clip.kind === 'SOUND') return null;
        pic = options.proxy && !options.final ? proxyFrame(strip, frame, options.proxy) : null;
        if (pic === null) pic = rawFrame(strip, clip, frame);
      } else if (strip.type === 'CLIP') pic = clipStripFrame(strip, frame);
      else if (strip.type === 'SCENE') pic = sceneFrame(strip, frame, width, height, options, depth);
      if (pic) last.set(strip.id, pic);
      if (pic === undefined) {
        // Not there yet: the one before it stands in, or nothing that would be taken for a picture that is missing.
        return (options.hold && last.get(strip.id)) || { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
      }
      return pic;
    };
  }
  const optionsOf = (options) => ({ full: options.full, masks: app.doc.masks, clips: app.doc.clips, channel: options.channel, missing: options.missing });

  return {
    provider, changes, later, buildProxy, builtSizes, sourceOf,
    /** How large the picture a strip showed last is, uncut: [width, height], or null before it showed one. */
    sizeOf(strip) { const pic = strip.type === 'IMAGE' ? app.imageCache()[strip.image] : last.get(strip.id); return pic ? pic.full ?? [pic.width, pic.height] : null; },
    onReady(f) { listeners.add(f); return () => listeners.delete(f); },
    /** A frame as far as it can be made at once: { rgba, whole }. `whole` is false while a picture is missing that is being decoded. */
    now(seq, frame, width, height, options = {}) {
      changes();
      const before = gather;
      gather = [];
      try {
        const rgba = compositeFrame(seq, frame, width, height, provider({ hold: true, ...options }), options.clear ?? false, optionsOf(options));
        return { rgba, whole: !gather.length };
      } finally { gather = before; }
    },
    /** A frame with every picture in it. */
    async full(seq, frame, width, height, options = {}) {
      for (let tries = 0; ; tries++) {
        changes();
        const before = gather;
        const waits = gather = [];
        let rgba;
        try { rgba = compositeFrame(seq, frame, width, height, provider(options), options.clear ?? false, optionsOf(options)); } finally { gather = before; }
        if (!waits.length) return rgba;
        if (tries > 2000) throw new Error('A picture of the sequence cannot be read');
        await Promise.all(waits);
      }
    },
    /** Whether a frame depends on more than the strips themselves. */
    hasScene: sequenceHasScene,
    forget() { small.clear(); texts.clear(); scenes.clear(); sceneDocs.clear(); proxies.clear(); last.clear(); failed.clear(); },
    dispose() { listeners.clear(); for (const { video } of videos.values()) video.removeAttribute('src'); videos.clear(); },
  };
}
