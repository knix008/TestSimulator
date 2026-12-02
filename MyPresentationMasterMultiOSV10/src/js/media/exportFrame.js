// Movie / GIF export: the real slide show (ShowEngine, its transitions incl. WebGL / Transform /
// object transitions, text builds by paragraph / word / letter, media, 3D models and their
// animations, recordings, soundtrack) runs in this hidden page (export.html) on a VIRTUAL
// CLOCK. performance.now, timers and requestAnimationFrame are replaced, every Web Animation
// is paused and seeked, media elements play virtually (their sound is logged and mixed
// offline), and each frame the show's DOM is serialised into an SVG <foreignObject> picture.
//
// The parent (media/exportMedia.js) calls window.__msmExport.run(opts, onFrame).

// ───────── virtual clock (installed before any show module loads) ─────────
const realSetTimeout = window.setTimeout.bind(window);
let now = 0;
let seq = 0;
const timers = new Map();
const rafs = new Map();
Object.defineProperty(performance, 'now', { value: () => now, configurable: true });
window.setTimeout = (fn, ms = 0, ...args) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args }); return id; };
window.clearTimeout = (id) => { timers.delete(id); };
window.setInterval = (fn, ms = 0, ...args) => { const id = ++seq; const iv = Math.max(4, Number(ms) || 0); timers.set(id, { at: now + iv, fn, args, iv }); return id; };
window.clearInterval = (id) => { timers.delete(id); };
window.requestAnimationFrame = (fn) => { const id = ++seq; rafs.set(id, fn); return id; };
window.cancelAnimationFrame = (id) => { rafs.delete(id); };

const mc = new MessageChannel();
const waiting = [];
mc.port1.onmessage = () => waiting.shift()?.();
/** A real macrotask: promise chains started by the show settle. */
const yieldReal = () => new Promise((r) => { waiting.push(r); mc.port2.postMessage(0); });
const settle = async (n = 3) => { for (let i = 0; i < n; i++) await yieldReal(); };

// ───────── Web Animations on the virtual clock ─────────
const anims = new Set();
const origAnimate = Element.prototype.animate;
function adopt(a) {
  if (a.__v) return;
  a.__v = true;
  a.__t0 = now;
  try { a.pause(); a.currentTime = 0; } catch { /* */ }
  anims.add(a);
}
Element.prototype.animate = function animate(kf, opt) { const a = origAnimate.call(this, kf, opt); adopt(a); return a; };
function stepAnims() {
  for (const a of document.getAnimations()) if (!a.__v && a.playState === 'running') adopt(a);
  let active = 0;
  for (const a of [...anims]) {
    if (a.playState === 'idle' || a.playState === 'finished') { anims.delete(a); continue; }
    if (a.playState === 'running') { a.__t0 = now - (Number(a.currentTime) || 0); a.pause(); }
    const t = (now - a.__t0) * (a.playbackRate || 1);
    const end = a.effect?.getComputedTiming?.().endTime ?? 0;
    if (Number.isFinite(end) && t >= end) { try { a.finish(); } catch { try { a.currentTime = end; } catch { /* */ } } anims.delete(a); }
    else { try { a.currentTime = Math.max(0, t); } catch { /* */ } }
    active++;
  }
  return active;
}

// ───────── media elements: virtual playback, sound logged for the offline mix ─────────
const MP = HTMLMediaElement.prototype;
const D = (n) => Object.getOwnPropertyDescriptor(MP, n);
const dCT = D('currentTime'), dSrc = D('src');
const medias = new Set();
const vs = (el) => {
  if (!el.__vm) { el.__vm = { playing: false, base: 0, at: 0, segs: [], cur: null, vol: 1, muted: false, log: [{ t: 0, v: 1, m: false }] }; medias.add(el); }
  return el.__vm;
};
const vtime = (el) => { const s = vs(el); return s.playing ? s.base + ((now - s.at) / 1000) * (el.playbackRate || 1) : s.base; };
const openSeg = (el) => { const s = vs(el); s.cur = { url: el.currentSrc || el.getAttribute('src') || '', at: now / 1000, off: s.base, end: null, el }; s.segs.push(s.cur); };
const closeSeg = (el) => { const s = vs(el); if (s.cur) { s.cur.end = now / 1000; s.cur = null; } };
Object.defineProperty(MP, 'currentTime', { configurable: true, get() { return vtime(this); }, set(v) { const s = vs(this); const was = s.playing; if (was) closeSeg(this); s.base = Number(v) || 0; s.at = now; if (was) openSeg(this); try { dCT.set.call(this, Number(v) || 0); } catch { /* */ } } });
Object.defineProperty(MP, 'paused', { configurable: true, get() { return !vs(this).playing; } });
Object.defineProperty(MP, 'ended', { configurable: true, get() { const d = this.duration; return !vs(this).playing && Number.isFinite(d) && vtime(this) >= d - 0.02; } });
Object.defineProperty(MP, 'volume', { configurable: true, get() { return vs(this).vol; }, set(v) { const s = vs(this); s.vol = Math.max(0, Math.min(1, Number(v) || 0)); s.log.push({ t: now / 1000, v: s.vol, m: s.muted }); } });
Object.defineProperty(MP, 'muted', { configurable: true, get() { return vs(this).muted; }, set(v) { const s = vs(this); s.muted = !!v; s.log.push({ t: now / 1000, v: s.vol, m: s.muted }); } });
Object.defineProperty(MP, 'src', { configurable: true, get() { return dSrc.get.call(this); }, set(v) { const s = vs(this); if (s.playing) { closeSeg(this); s.playing = false; } s.base = 0; dSrc.set.call(this, v); } });
MP.play = function play() {
  const s = vs(this);
  if (!s.playing) {
    if (Number.isFinite(this.duration) && s.base >= this.duration - 0.02) s.base = 0;
    s.playing = true; s.at = now; openSeg(this);
    this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing'));
  }
  return Promise.resolve();
};
MP.pause = function pause() {
  const s = vs(this);
  if (s.playing) { s.base = vtime(this); closeSeg(this); s.playing = false; this.dispatchEvent(new Event('pause')); }
};
function stepMedia() {
  let video = 0;
  for (const el of medias) {
    const s = el.__vm;
    if (!s.playing) continue;
    if (!el.isConnected && el.localName === 'video') { el.pause(); continue; }
    const d = el.duration;
    if (Number.isFinite(d) && d > 0 && vtime(el) >= d) {
      if (el.loop) { const over = vtime(el) - d; closeSeg(el); s.base = over % d; s.at = now; openSeg(el); }
      else { closeSeg(el); s.base = d; s.playing = false; el.dispatchEvent(new Event('pause')); el.dispatchEvent(new Event('ended')); continue; }
    }
    el.dispatchEvent(new Event('timeupdate'));
    if (el.localName === 'video' && el.isConnected) video++;
  }
  return video;
}
/** Seek the real decoders of visible videos to their virtual time. */
async function seekVideos(root, frameDur) {
  const waits = [];
  for (const v of root.querySelectorAll('video')) {
    const want = vtime(v);
    let cur = 0;
    try { cur = dCT.get.call(v); } catch { /* */ }
    if (v.readyState >= 1 && Math.abs(cur - want) > frameDur / 2) {
      waits.push(new Promise((r) => {
        const done = () => { v.removeEventListener('seeked', done); r(); };
        v.addEventListener('seeked', done);
        try { dCT.set.call(v, Math.max(0, Math.min(want, (v.duration || want + 1) - 0.01))); } catch { r(); }
        window.__realTimeout(done, 2000);
      }));
    }
  }
  await Promise.all(waits);
}
window.__realTimeout = (fn, ms) => realSetTimeout(fn, ms);

// ───────── built-in sounds (WebAudio): one offline context on the virtual clock ─────────
let offline = null;
const RealAC = window.AudioContext;
window.AudioContext = window.webkitAudioContext = function VirtualAudioContext() {
  if (!offline) return new RealAC();
  return new Proxy(offline, {
    get(t, p) {
      if (p === 'currentTime') return now / 1000;
      if (p === 'state') return 'running';
      if (p === 'resume' || p === 'suspend' || p === 'close') return async () => {};
      const v = t[p];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
};

// ───────── rasterising the show's DOM ─────────
const RCSS = `.slide .tp{margin:0}.el-text-inner .tp::marker{color:var(--marker-color);font-size:var(--marker-size)}.slide .img-ph,.slide .video-badge,.slide .audio-badge{display:none}*{box-sizing:border-box}.media-bar{display:none!important}`;
const SKIP_KEYS = new Set(['offset', 'easing', 'composite', 'computedOffset']);
const kebab = (p) => (p.startsWith('--') ? p : p.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`));

function cloneLive(root) {
  const clone = root.cloneNode(true);
  const src = [root, ...root.querySelectorAll('*')];
  const dst = [clone, ...clone.querySelectorAll('*')];
  for (let i = src.length - 1; i >= 0; i--) {
    const s = src[i], d = dst[i];
    if (!d) continue;
    const list = s.getAnimations ? s.getAnimations() : [];
    if (list.length) {
      const props = new Set();
      for (const a of list) for (const k of a.effect?.getKeyframes?.() || []) for (const p of Object.keys(k)) if (!SKIP_KEYS.has(p)) props.add(kebab(p));
      const cs = getComputedStyle(s);
      for (const p of props) d.style.setProperty(p, cs.getPropertyValue(p));
    }
    const tag = s.localName;
    if (tag === 'canvas' || (tag === 'video' && s.readyState >= 2)) {
      const img = document.createElement('img');
      try {
        if (tag === 'canvas') img.src = s.width && s.height ? s.toDataURL('image/png') : '';
        else {
          const c = document.createElement('canvas');
          c.width = s.videoWidth || 2; c.height = s.videoHeight || 2;
          c.getContext('2d').drawImage(s, 0, 0, c.width, c.height);
          img.src = c.toDataURL('image/jpeg', 0.92);
        }
      } catch { img.src = ''; }
      img.setAttribute('style', `${s.getAttribute('style') || ''};${tag === 'canvas' && !/width/.test(s.getAttribute('style') || '') ? `width:${s.width}px;height:${s.height}px;` : ''}${tag === 'video' ? `object-fit:${getComputedStyle(s).objectFit};` : ''}`);
      if (s.className) img.setAttribute('class', typeof s.className === 'string' ? s.className : '');
      d.replaceWith(img);
    } else if (tag === 'video') {
      const poster = s.getAttribute('poster');
      const img = document.createElement(poster ? 'img' : 'div');
      if (poster) img.setAttribute('src', poster);
      img.setAttribute('style', `${s.getAttribute('style') || ''};background:#000`);
      d.replaceWith(img);
    } else if (tag === 'audio' || tag === 'script' || tag === 'track') d.remove();
  }
  return clone;
}

async function rasterize(host, size, out) {
  const clone = cloneLive(host);
  clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const html = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${out.width}" height="${out.height}" viewBox="0 0 ${size.w} ${size.h}"><foreignObject x="0" y="0" width="${size.w}" height="${size.h}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${size.w}px;height:${size.h}px;overflow:hidden;background:#000"><style>${RCSS}</style>${html}</div></foreignObject></svg>`;
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('frame render failed')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const g = out.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, out.width, out.height);
  g.drawImage(img, 0, 0, out.width, out.height);
}

const bytesToB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

/**
 * opts: { doc, media: Map(id → { mime, data }), width, height, fps, seconds, clickGap, audio, estimate, signal }
 * onFrame(canvas, timeSec, changed) — awaited; frames come at a constant rate.
 * → { duration, audio: AudioBuffer | null }
 */
async function run(opts, onFrame) {
  const doc = opts.doc;
  const size = doc.size;
  const fps = opts.fps || 30;
  const frameMs = 1000 / fps;
  const urls = new Map();
  for (const [id, m] of opts.media) urls.set(id, /^image\//.test(m.mime) ? `data:${m.mime};base64,${bytesToB64(m.data)}` : URL.createObjectURL(new Blob([m.data], { type: m.mime })));
  const mediaUrl = (id) => urls.get(id) || '';
  if (opts.audio !== false) {
    const len = Math.max(1, Math.ceil(Math.min(1800, opts.estimate || 60) * 48000));
    offline = new OfflineAudioContext(2, len, 48000);
  }
  const host = document.getElementById('show');
  host.style.cssText = `position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;overflow:hidden`;
  const { ShowEngine } = await import('../show/engine.js');
  const live = await import('./live.js');
  const engine = new ShowEngine(host, doc, mediaUrl, { interactive: false, endBlack: true, labels: { end: '' }, windowed: true, export: true });
  // the engine's own snapshot (WebGL transitions) is real async work: the clock waits for it
  let pending = 0;
  const snap = engine.snapshot?.bind(engine);
  if (snap) engine.snapshot = async (...a) => { pending++; try { return await snap(...a); } finally { pending--; } };
  let enteredAt = 0, lastIndex = -1, idleSince = null, changed = true, exited = false;
  engine.on('exit', () => { exited = true; });
  engine.on('state', (s) => { changed = true; if (s.index !== lastIndex) { lastIndex = s.index; enteredAt = now; idleSince = null; } });
  const out = document.createElement('canvas');
  out.width = opts.width; out.height = opts.height;
  const owns = (s) => s && (s.transition?.advance?.after != null || (doc.settings?.useRecordings !== false && s.recording?.duration > 0));
  const playingVideoLoop = () => {
    let wait = false, loops = false;
    for (const el of medias) {
      if (!el.__vm.playing || el.localName !== 'video' || !engine.layer?.contains(el)) continue;
      const id = el.dataset.mediaEl;
      const model = engine.slide?.elements?.find((x) => x.id === id);
      if (model?.loop) loops = true; else wait = true;
    }
    return { wait, loops };
  };
  const capFrames = Math.ceil((opts.maxSeconds || 3600) * fps);
  let frame = 0;
  await settle(4);
  for (; frame < capFrames; frame++) {
    if (opts.signal?.aborted) break;
    // real async work of the show (snapshots, 3D model loading) finishes before time moves on
    for (let i = 0; i < 400 && (pending > 0 || live.pendingModels?.() > 0); i++) await new Promise((r) => window.__realTimeout(r, 15));
    if (engine.ended || exited) break;
    // drive the show: builds and slide changes the way a presenter clicking would
    const busy = !!engine.busy || anims.size > 0;
    if (!busy && !owns(engine.slide)) {
      if (idleSince == null) idleSince = now;
      const moreSteps = engine.step + 1 < (engine.steps?.length || 1);
      const v = playingVideoLoop();
      let wait = moreSteps ? (opts.clickGap ?? 1) * 1000 : Math.max(0, opts.seconds * 1000 - (now - enteredAt));
      if (!moreSteps && v.wait) wait = Infinity;
      if (now - idleSince >= wait) { idleSince = null; engine.next().catch(() => {}); await settle(); }
    } else idleSince = null;
    // advance the clock to this frame
    const T = frame * frameMs;
    let fired = false;
    for (;;) {
      let next = null;
      for (const [id, x] of timers) if (x.at <= T && (!next || x.at < next[1].at)) next = [id, x];
      if (!next) break;
      const [id, x] = next;
      now = Math.max(now, x.at);
      if (x.iv) x.at = now + x.iv; else timers.delete(id);
      try { x.fn(...x.args); } catch (e) { console.warn('export timer', e); }
      fired = true;
      await settle(1);
    }
    now = T;
    const nAnim = stepAnims();
    const nVideo = stepMedia();
    await settle(2);
    await seekVideos(host, frameMs / 1000);
    const cbs = [...rafs.values()];
    rafs.clear();
    for (const fn of cbs) { try { fn(now); } catch (e) { console.warn('export raf', e); } }
    const dirty = changed || fired || nAnim > 0 || nVideo > 0 || cbs.length > 0 || frame === 0;
    changed = false;
    if (dirty) await rasterize(host, size, out);
    await onFrame(out, T / 1000, dirty);
    await settle(1);
  }
  const duration = frame * frameMs / 1000;
  for (const el of medias) if (el.__vm.playing) { closeSeg(el); el.__vm.playing = false; }
  engine.destroy();
  let audio = null;
  if (offline) {
    const bufs = new Map();
    const decode = async (url) => {
      if (!bufs.has(url)) bufs.set(url, (async () => { try { return await offline.decodeAudioData(await (await fetch(url)).arrayBuffer()); } catch { return null; } })());
      return bufs.get(url);
    };
    for (const el of medias) {
      const s = el.__vm;
      for (const seg of s.segs) {
        const end = Math.min(seg.end ?? duration, duration);
        if (!seg.url || end - seg.at < 0.01) continue;
        const buf = await decode(seg.url);
        if (!buf || seg.off >= buf.duration) continue;
        const src = offline.createBufferSource();
        src.buffer = buf;
        const gn = offline.createGain();
        src.connect(gn).connect(offline.destination);
        const val = (e) => (e.m ? 0 : e.v);
        let initial = s.log[0];
        for (const e of s.log) if (e.t <= seg.at) initial = e;
        gn.gain.setValueAtTime(val(initial), seg.at);
        let lastV = val(initial);
        for (const e of s.log) if (e.t > seg.at && e.t < end && Math.abs(val(e) - lastV) > 0.004) { gn.gain.setValueAtTime(val(e), e.t); lastV = val(e); }
        src.start(seg.at, seg.off, Math.max(0, end - seg.at));
      }
    }
    try { audio = await offline.startRendering(); } catch { audio = null; }
  }
  for (const u of urls.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
  return { duration, audio };
}

window.__msmExport = { run, ready: true };
