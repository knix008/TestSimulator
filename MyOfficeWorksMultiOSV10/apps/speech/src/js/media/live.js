// Live media nodes in the editor and the slide show: the camera feed of 'camera' elements,
// WebGL views of 'model3d' elements (animated by the 3D effects through CSS custom
// properties), and editor playback that survives re-renders. A MutationObserver finds the
// nodes render.js emits (data-live / data-media-el) wherever slides are drawn in this page.
import { loadModelUrl, renderModel, animFromStyle } from './three3d.js';

const views = new Set();          // { node, info, model?, last, failed }
const overrides = new Map();      // element id → partial params (live drag in the editor)
const cams = new Map();           // deviceId → { promise, stream, users }
export const editorPlayback = new Map();   // element id → { time, playing }
let started = false;
let raf = 0;

export const LIVE_CSS = `
.media-bar{position:absolute;display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;border-radius:15px;background:rgba(15,23,42,.88);color:#fff;font:12px "Segoe UI","Malgun Gothic",sans-serif;z-index:40;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:auto;user-select:none}
.media-bar button{width:24px;height:24px;border:none;border-radius:12px;background:transparent;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.media-bar button:hover{background:rgba(255,255,255,.16)}
.media-bar button svg{width:18px;height:18px}
.media-bar input[type=range]{flex:1;min-width:60px;height:4px;accent-color:#60a5fa}
.media-bar .mb-time{min-width:84px;text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}
.media-bar .mb-vol{width:56px;flex:0 0 56px}
.media-bar .mb-bm{position:absolute;top:2px;width:7px;height:7px;margin-left:-3px;border-radius:50%;background:#facc15;border:1px solid #000;pointer-events:none}
.el-video::cue,.show-stage video::cue{font:26px "Segoe UI","Malgun Gothic",sans-serif;background:rgba(0,0,0,.72);color:#fff}
.m3d-rot-handle{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(255,255,255,.92);border:2px solid #2563eb;box-shadow:0 2px 8px rgba(0,0,0,.3);cursor:grab;z-index:30;display:flex;align-items:center;justify-content:center;pointer-events:auto}
.m3d-rot-handle svg{width:30px;height:30px}
.m3d-zoom-handle{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;border:2px solid #16a34a;cursor:ns-resize;z-index:30;display:flex;align-items:center;justify-content:center;pointer-events:auto}
.m3d-zoom-handle svg{width:18px;height:18px}
.m3d-pan-cover{position:absolute;cursor:move;z-index:29;pointer-events:auto;background:repeating-linear-gradient(45deg,rgba(37,99,235,.06) 0 8px,transparent 8px 16px);outline:2px dashed #16a34a}
.show-media-full{position:absolute!important;left:0!important;top:0!important;width:100%!important;height:100%!important;z-index:6!important;transform:none!important;background:#000}
`;

function injectCss(doc = document) {
  if (doc.getElementById('msm-media-css')) return;
  const s = doc.createElement('style');
  s.id = 'msm-media-css';
  s.textContent = LIVE_CSS;
  doc.head.appendChild(s);
}

/** Custom properties the 3D effects animate (registered, so Web Animations interpolate them). */
export function registerAnimProps() {
  if (!window.CSS?.registerProperty) return;
  for (const [name, initial] of [['--m3d-yaw', '0'], ['--m3d-pitch', '0'], ['--m3d-roll', '0'], ['--m3d-lift', '0'], ['--m3d-scale', '1']]) {
    try { CSS.registerProperty({ name, syntax: '<number>', inherits: true, initialValue: initial }); } catch { /* already */ }
  }
}

const infoOf = (node) => { try { return JSON.parse(node.dataset.info || '{}'); } catch { return {}; } };

// ── camera ──
export async function cameraStream(deviceId = '') {
  let c = cams.get(deviceId);
  if (!c) {
    c = { users: 0, stream: null };
    c.promise = navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((s) => { c.stream = s; return s; })
      .catch((e) => { cams.delete(deviceId); throw e; });
    cams.set(deviceId, c);
  }
  return c.promise;
}
function releaseCams() {
  // a feed nobody shows for a moment is stopped (camera light off)
  const used = new Set([...document.querySelectorAll('video.el-camera')].filter((v) => v.srcObject).map((v) => v.srcObject));
  for (const [id, c] of cams) {
    if (c.stream && !used.has(c.stream) && !c.keep) { c.stream.getTracks().forEach((t) => t.stop()); cams.delete(id); }
  }
}
async function hydrateCamera(node) {
  if (node._live || window.__msmExport) return;   // exports show the placeholder, never the camera
  node._live = true;
  const info = infoOf(node);
  try {
    const s = await cameraStream(info.deviceId || '');
    if (!node.isConnected) return;
    node.srcObject = s;
    node.play?.().catch(() => {});
    const ph = node.parentElement?.querySelector('.el-cam-ph');
    node.addEventListener('playing', () => { if (ph) ph.style.display = 'none'; }, { once: true });
  } catch { /* no camera / denied: the placeholder stays */ }
}

// ── 3D ──
function hydrateModel(node) {
  if (node._live) return;
  node._live = true;
  const v = { node, info: infoOf(node), model: null, last: '', t0: performance.now() };
  views.add(v);
  loadModelUrl(v.info.src, v.info.format, { color: v.info.color }).then((m) => { v.model = m; v.last = ''; kick(); }).catch(() => { v.failed = true; });
  kick();
}
export function setOverride(id, params) { overrides.set(id, { ...(overrides.get(id) || {}), ...params }); kick(); }
export function clearOverride(id) { overrides.delete(id); kick(); }
export const hasOverrides = () => overrides.size > 0;
/** 3D views still loading their model (the export waits for them). */
export const pendingModels = () => [...views].filter((v) => v.node.isConnected && !v.model && !v.failed).length;

function kick() { if (!raf) raf = requestAnimationFrame(loop); }
function loop() {
  raf = 0;
  let animating = false;
  for (const v of [...views]) {
    if (!v.node.isConnected) { views.delete(v); continue; }
    if (!v.model) { if (!v.failed) animating = true; continue; }
    const cs = getComputedStyle(v.node);
    const anim = animFromStyle(cs);
    const ov = overrides.get(v.info.id) || {};
    const r = v.node.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const k = Math.min(3, (window.devicePixelRatio || 1));
    const w = Math.min(2048, r.width * k), h = Math.min(2048, r.height * k);
    const am = v.info.animation;
    const clipOn = am?.play !== false && v.model.userData?.clips?.length;
    const clip = clipOn ? { index: am?.clip || 0, loop: am?.loop !== false, time: ((performance.now() - v.t0) / 1000) * (am?.speed || 1) } : null;
    const params = { rot: ov.rot || v.info.rot, zoom: ov.zoom ?? v.info.zoom, pan: ov.pan || v.info.pan, anim, clip };
    const key = JSON.stringify(params) + Math.round(w) + 'x' + Math.round(h);
    if (key !== v.last) {
      try { renderModel(v.model, params, v.node, w, h); v.last = key; } catch (e) { v.failed = true; console.warn('3D view', e); }
      const poster = v.node.parentElement?.querySelector('.m3d-poster');
      if (poster) poster.style.visibility = 'hidden';
    }
    // keep watching while an animation can change the custom properties
    if (clipOn || v.node.closest('.show-stage') || v.node.getAnimations?.().length || overrides.has(v.info.id)) animating = true;
  }
  if (animating || views.size && [...views].some((v) => v.node.closest('.el-anim'))) kick();
}

// ── editor playback (the canvas re-renders on every change) ──
function hydrateMediaEl(node) {
  if (node._live) return;
  node._live = true;
  if (node.closest('.show-stage, .show-host')) return;   // the show engine runs these
  const info = infoOf(node);
  const st = editorPlayback.get(info.id);
  if (st) {
    const resume = () => { try { node.currentTime = st.time; } catch { /* */ } if (st.playing) { node.muted = false; node.play().catch(() => {}); } };
    if (node.readyState >= 1) resume(); else node.addEventListener('loadedmetadata', resume, { once: true });
  }
}

function scan(root) {
  if (!root.querySelectorAll) return;
  const list = root.matches?.('[data-live], [data-media-el]') ? [root] : [];
  list.push(...root.querySelectorAll('[data-live], [data-media-el]'));
  for (const n of list) {
    if (n.dataset.live === 'camera') hydrateCamera(n);
    else if (n.dataset.live === 'model3d') hydrateModel(n);
    else if (n.dataset.mediaEl) hydrateMediaEl(n);
  }
}

let releaseT = 0;
export function startLive(doc = document) {
  if (started) return;
  started = true;
  injectCss(doc);
  registerAnimProps();
  const mo = new MutationObserver((recs) => {
    let removed = false;
    for (const r of recs) { for (const n of r.addedNodes) if (n.nodeType === 1) scan(n); if (r.removedNodes.length) removed = true; }
    if (removed) { clearTimeout(releaseT); releaseT = setTimeout(releaseCams, 1500); }
  });
  mo.observe(doc.body, { childList: true, subtree: true });
  scan(doc.body);
  // zoom / window size change the drawing size of 3D views
  setInterval(() => { if (views.size) kick(); }, 400);
}

if (typeof document !== 'undefined' && document.body) startLive();
else if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => startLive(), { once: true });
