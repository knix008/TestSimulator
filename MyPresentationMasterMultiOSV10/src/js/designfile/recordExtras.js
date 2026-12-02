// package designfile — Record Slide Show additions:
//  * Teleprompter: the speaker notes scroll at an adjustable speed in a band at the top of the
//    recording stage (where the camera is), running while recording.
//  * Camera background: blur or replace the background of the camera video.
//    - Blur uses the platform's on-device segmentation when the camera track offers it
//      (MediaStreamTrack `backgroundBlur`, e.g. Windows Studio Effects) — no model is shipped.
//    - Otherwise a simple person segmentation: the background is learned from a few frames without
//      the speaker ("Learn Background"); pixels that differ from it are the person (feathered mask).
//      Before a background is learned, a soft portrait blur (sharp centre ellipse) is used.
//    - Replace (color key): pixels near the key colour (e.g. a green screen) are replaced with a
//      colour, a blur of the frame, or a picture.
import { t } from '../core/i18n.js';
import { h, ibtn, select, range } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { personMask, keyMask } from './camMask.js';
export { colorDist2, personMask, keyMask } from './camMask.js';

// ── teleprompter ──
export function createTeleprompter({ stage, getState }) {
  const st = { on: false, speed: Number(localStorage.getItem('msm.tpSpeed') || 30), size: Number(localStorage.getItem('msm.tpSize') || 22), pos: 0, playing: true, text: '' };
  const band = h('div', { class: 'df-tp', style: 'display:none;position:absolute;left:8%;right:8%;top:0;height:30%;z-index:22;background:#000000c0;color:#fff;overflow:hidden;border-radius:0 0 10px 10px;padding:8px 14px;box-sizing:border-box;pointer-events:none' });
  const inner = h('div', { class: 'df-tp-text', style: 'white-space:pre-wrap;line-height:1.45;text-align:center;font-family:Segoe UI,Malgun Gothic,sans-serif;will-change:transform' });
  band.appendChild(inner);
  stage.appendChild(band);
  const speed = range(st.speed, { min: 0, max: 150, onChange: (v) => { st.speed = v; try { localStorage.setItem('msm.tpSpeed', v); } catch { /* */ } } });
  speed.classList.add('df-tp-speed');
  const size = range(st.size, { min: 12, max: 48, onChange: (v) => { st.size = v; inner.style.fontSize = `${v}px`; try { localStorage.setItem('msm.tpSize', v); } catch { /* */ } } });
  size.classList.add('df-tp-size');
  const play = ibtn('pause', '', () => { st.playing = !st.playing; paint(); }, { title: t('df.tpPause'), cls: 'df-tp-play' });
  const restart = ibtn('refresh', '', () => { st.pos = 0; place(); }, { title: t('df.tpRestart'), cls: 'df-tp-restart' });
  const toggle = ibtn('dfTeleprompter', t('df.teleprompter'), () => setOn(!st.on), { cls: 'df-tp-toggle' });
  const controls = h('span', { class: 'df-tp-controls' }, toggle, play, restart, h('span', { class: 'df-tp-l', text: t('df.tpSpeed') }), speed, h('span', { class: 'df-tp-l', text: t('df.tpSize') }), size);
  const paint = () => {
    toggle.classList.toggle('on', st.on);
    play.innerHTML = icon(st.playing ? 'pause' : 'play');
    play.title = t(st.playing ? 'df.tpPause' : 'df.tpPlay');
    band.style.display = st.on ? 'block' : 'none';
    inner.style.fontSize = `${st.size}px`;
  };
  const place = () => { inner.style.transform = `translateY(${-st.pos}px)`; };
  function setOn(v) { st.on = v; paint(); try { localStorage.setItem('msm.tpOn', v ? '1' : '0'); } catch { /* */ } }
  let last = performance.now();
  let raf = 0;
  const loop = (now) => {
    const dt = Math.min(0.2, (now - last) / 1000); last = now;
    const rec = getState?.() === 'rec';
    if (st.on && st.playing && rec && st.speed > 0) {
      const max = Math.max(0, inner.scrollHeight - band.clientHeight * 0.4);
      st.pos = Math.min(max, st.pos + st.speed * dt);
      place();
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  try { if (localStorage.getItem('msm.tpOn') === '1') st.on = true; } catch { /* */ }
  paint();
  return {
    controls, band, state: st,
    setText(text) { if (text === st.text) return; st.text = text || ''; inner.textContent = st.text || t('df.tpEmpty'); st.pos = 0; place(); },
    setOn, destroy() { cancelAnimationFrame(raf); band.remove(); },
  };
}

// ── camera background ──
export const CAM_FX = ['off', 'blur', 'replace'];
const hexRgb = (c) => { const m = /^#?([0-9a-f]{6})/i.exec(c || ''); const n = m ? parseInt(m[1], 16) : 0x00b140; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

/**
 * Wraps a camera stream: returns { stream, setMode, learn, controls, destroy, info }.
 * `stream` is what the camera shows and records (the processed canvas, or the raw stream with the
 * platform blur on).
 */
export function createCameraFx(raw, { mode = localStorage.getItem('msm.camFx') || 'off' } = {}) {
  const track = raw.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() || {};
  const native = Array.isArray(caps.backgroundBlur) ? caps.backgroundBlur.includes(true) : !!caps.backgroundBlur;
  const set = track?.getSettings?.() || {};
  const W = set.width || 640, H = set.height || 480;
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.srcObject = raw; video.play().catch(() => {});
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  const SW = 160, SH = Math.round(160 * H / W);
  const small = document.createElement('canvas'); small.width = SW; small.height = SH;
  const sg = small.getContext('2d', { willReadFrequently: true });
  const maskC = document.createElement('canvas'); maskC.width = SW; maskC.height = SH;
  const mg = maskC.getContext('2d');
  const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
  const tg = tmp.getContext('2d');
  const st = { mode, key: localStorage.getItem('msm.camKey') || '#00b140', tol: 80, replace: localStorage.getItem('msm.camReplace') || 'blur', color: '#1f2937', image: null, bg: null, learning: 0, acc: null, usingNative: false };
  let timer = 0;
  const stream = out.captureStream(30);
  for (const a of raw.getAudioTracks()) stream.addTrack(a);
  function drawFrame() {
    if (video.readyState < 2) return;
    if (st.mode === 'off' || st.usingNative) { g.drawImage(video, 0, 0, W, H); return; }
    sg.drawImage(video, 0, 0, SW, SH);
    const f = sg.getImageData(0, 0, SW, SH).data;
    if (st.learning > 0) {
      st.acc ||= new Float32Array(f.length);
      for (let i = 0; i < f.length; i++) st.acc[i] += f[i];
      st.learning--;
      if (!st.learning) { const n = 12; st.bg = new Uint8ClampedArray(st.acc.map((v) => v / n)); st.acc = null; paint(); }
    }
    let m;
    if (st.mode === 'replace') m = keyMask(f, SW, SH, hexRgb(st.key), st.tol);
    else if (st.bg) m = personMask(f, st.bg, SW, SH);
    else { m = new Float32Array(SW * SH); for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) { const dx = (x - SW / 2) / (SW * 0.3), dy = (y - SH * 0.55) / (SH * 0.55); const r = Math.hypot(dx, dy); m[y * SW + x] = r < 0.85 ? 1 : r < 1.15 ? (1.15 - r) / 0.3 : 0; } }
    const md = mg.createImageData(SW, SH);
    for (let i = 0; i < m.length; i++) { md.data[i * 4 + 3] = Math.round(m[i] * 255); }
    mg.putImageData(md, 0, 0);
    // background layer
    if (st.mode === 'replace' && st.replace === 'color') { g.fillStyle = st.color; g.fillRect(0, 0, W, H); }
    else if (st.mode === 'replace' && st.replace === 'image' && st.image) g.drawImage(st.image, 0, 0, W, H);
    else { g.filter = 'blur(14px)'; g.drawImage(video, -20, -20, W + 40, H + 40); g.filter = 'none'; }
    // the person: frame through the (smoothly upscaled) mask
    tg.clearRect(0, 0, W, H);
    tg.drawImage(video, 0, 0, W, H);
    tg.globalCompositeOperation = 'destination-in';
    tg.filter = 'blur(3px)';
    tg.drawImage(maskC, 0, 0, W, H);
    tg.filter = 'none';
    tg.globalCompositeOperation = 'source-over';
    g.drawImage(tmp, 0, 0);
  }
  timer = setInterval(drawFrame, 1000 / 30);
  async function setMode(m) {
    st.mode = m;
    try { localStorage.setItem('msm.camFx', m); } catch { /* */ }
    st.usingNative = false;
    if (native) { try { await track.applyConstraints({ backgroundBlur: m === 'blur' }); st.usingNative = m === 'blur'; } catch { st.usingNative = false; } }
    paint();
  }
  const learn = () => { st.learning = 12; st.acc = null; };
  const modeSel = select(CAM_FX.map((v) => ({ value: v, label: t(`df.cam.${v}`) })), st.mode, (v) => setMode(v));
  modeSel.classList.add('df-cam-mode');
  const learnBtn = ibtn('dfLearnBg', t('df.cam.learn'), () => learn(), { title: t('df.cam.learnTip'), cls: 'df-cam-learn' });
  const key = h('input', { type: 'color', value: st.key, class: 'df-cam-key', title: t('df.cam.key') });
  key.addEventListener('input', () => { st.key = key.value; try { localStorage.setItem('msm.camKey', key.value); } catch { /* */ } });
  const repl = select([{ value: 'blur', label: t('df.cam.withBlur') }, { value: 'color', label: t('df.cam.withColor') }, { value: 'image', label: t('df.cam.withImage') }], st.replace, async (v) => {
    st.replace = v;
    try { localStorage.setItem('msm.camReplace', v); } catch { /* */ }
    if (v === 'image' && !st.image) {
      const P = await import('../io/platform.js');
      const f = (await P.pickFiles({ filters: P.FILTERS.image }))[0];
      if (f) { const img = new Image(); img.src = URL.createObjectURL(new Blob([f.bytes])); await img.decode().catch(() => {}); st.image = img; }
    }
  });
  repl.classList.add('df-cam-replace');
  const note = h('span', { class: 'df-cam-note' });
  const controls = h('span', { class: 'df-cam' }, h('span', { class: 'df-tp-l', text: t('df.cam.bg') }), modeSel, learnBtn, key, repl, note);
  function paint() {
    learnBtn.hidden = !(st.mode === 'blur' && !st.usingNative);
    key.hidden = repl.hidden = st.mode !== 'replace';
    note.textContent = st.mode === 'blur' ? (st.usingNative ? t('df.cam.native') : st.bg ? t('df.cam.learned') : t('df.cam.soft')) : '';
  }
  setMode(st.mode);
  return {
    stream, setMode, learn, controls, state: st, native,
    destroy() { clearInterval(timer); video.srcObject = null; for (const tr of stream.getVideoTracks()) tr.stop(); },
  };
}
