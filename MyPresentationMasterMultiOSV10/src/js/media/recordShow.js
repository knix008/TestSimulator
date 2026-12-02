// Record Slide Show: the slides run in a
// recording window; per slide it records the narration (microphone), an optional camera
// (camera) video, ink / highlighter / laser with time stamps and the build-click timings.
// Pause / resume, retake the current slide, clear the current / all recordings. Saved as
// slide.recording = { media, video, duration, steps, ink, camVideo } (Architecture.md).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast, alertBox, confirmBox } from '../editor/dialogs.js';
import { h, ibtn, check } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { ShowEngine } from '../show/engine.js';
import { fmtTime, drawInkAt } from './showMedia.js';
import { normalizeRecording } from './mediaModel.js';
import { createTeleprompter, createCameraFx } from '../designfile/recordExtras.js';   // package designfile: teleprompter, camera background

const STYLE = `
.rs-wrap{display:grid;grid-template-columns:1fr 230px;gap:10px;padding:10px 12px}
.rs-bar{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--border)}
.rs-bar .ibtn{height:30px;padding:0 9px}
.rs-bar .ibtn.on{background:var(--bg-selected);border-color:var(--accent)}
.rs-bar .ibtn.rec{background:#dc2626;border-color:#dc2626;color:#fff}
.rs-sep{width:1px;height:22px;background:var(--border);margin:0 3px}
.rs-stage{position:relative;background:#000;border-radius:6px;overflow:hidden}
.rs-host{position:absolute;inset:0}
.rs-ink{position:absolute;inset:0;width:100%;height:100%;z-index:20}
.rs-camvideo{position:absolute;z-index:21;object-fit:cover;border-radius:50%;border:3px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,.45);cursor:move;transform:scaleX(-1);background:#111}
.rs-side{display:flex;flex-direction:column;gap:8px;min-width:0}
.rs-time{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;font-size:12px}
.rs-time b{font:600 20px/1.1 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
.rs-notes{flex:1;min-height:120px;overflow:auto;border:1px solid var(--border);border-radius:5px;padding:8px;font-size:13px;white-space:pre-wrap;background:var(--bg-secondary)}
.rs-state{font-weight:600;font-size:12px;padding:3px 8px;border-radius:10px;background:var(--bg-tertiary);align-self:flex-start}
.rs-state.rec{background:#dc2626;color:#fff}
.rs-nav{display:flex;gap:6px}
.rs-nav .ibtn{flex:1;height:30px}
.rs-meter{height:8px;border-radius:4px;background:var(--bg-tertiary);overflow:hidden}
.rs-meter i{display:block;height:100%;width:0;background:linear-gradient(90deg,#22c55e 0 60%,#f59e0b 75%,#ef4444)}
.rs-colors{display:flex;gap:3px}
.rs-colors i{width:16px;height:16px;border-radius:50%;cursor:pointer;border:2px solid transparent}
.rs-colors i.on{border-color:var(--text-primary)}
`;
const audioMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
const videoMime = () => ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
const base = (m) => (m || '').split(';')[0];

/** Throw-away encode so the first real camera segment is not lost to encoder start-up. */
async function warmUp(stream) {
  try {
    const r = new MediaRecorder(stream, { mimeType: videoMime() || undefined });
    let size = 0;
    r.ondataavailable = (e) => { size += e.data.size; };
    r.start();
    for (let i = 0; i < 30 && size < 300; i++) { await new Promise((res) => setTimeout(res, 150)); try { r.requestData(); } catch { break; } }
    r.stop();
  } catch { /* */ }
}

export async function recordShow({ from = 0 } = {}) {
  if (!store.doc) return;
  if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) { alertBox(t('md.noRecorder'), { kind: 'error' }); return; }
  const doc = store.doc;
  const W = 704, H = Math.round(Math.min(460, W * doc.size.h / doc.size.w));
  const SW = Math.round(H * doc.size.w / doc.size.h);
  const st = {
    state: 'idle', mic: null, cam: null, micOn: true, camOn: false, tool: null, color: '#ff3b30',
    seg: null, results: new Map(), camera: { x: 0.76, y: 0.72, w: 0.2, shape: 'ellipse' }, totalActive: 0, ac: null, an: null,
  };
  if (typeof window !== 'undefined') window.__msmRecordShow = st;   // tests / diagnostics
  // ── UI ──
  const host = h('div', { class: 'rs-host' });
  const ink = h('canvas', { class: 'rs-ink', width: doc.size.w, height: doc.size.h });
  const camVideo = h('video', { class: 'rs-camvideo', autoplay: true, playsinline: true, style: 'display:none' });
  camVideo.muted = true;
  const stage = h('div', { class: 'rs-stage', style: `width:${SW}px;height:${H}px` }, host, ink, camVideo);
  const stateLbl = h('span', { class: 'rs-state', text: t('md.rs.ready') });
  const slideT = h('b', { text: '0:00.0' }), totalT = h('b', { text: '0:00.0' });
  const slideNo = h('span', { text: '' });
  const notes = h('div', { class: 'rs-notes' });
  const meter = h('div', { class: 'rs-meter' }, h('i'));
  const recBtn = ibtn('record', t('md.record'), () => toggleRecord(), { cls: 'rec' });
  const stopBtn = ibtn('stop', t('md.stop'), () => stopAll());
  const retakeBtn = ibtn('refresh', t('md.retake'), () => retake());
  const clearCur = ibtn('clearRec', t('md.clearThis'), () => clearSlide(false));
  const clearAll = ibtn('trash', t('cmd.clearRecordingAll'), () => clearSlide(true));
  const tools = {};
  for (const [id, ic] of [['pen', 'pen'], ['highlighter', 'highlight'], ['laser', 'laser'], ['eraser', 'eraser']]) tools[id] = ibtn(ic, '', () => setTool(id), { title: t(`md.rs.${id}`) });
  const colors = h('div', { class: 'rs-colors' });
  for (const c of ['#ff3b30', '#2563eb', '#16a34a', '#f59e0b', '#111111', '#ffffff']) {
    const sw = h('i', { style: `background:${c}`, title: c });
    sw.addEventListener('click', () => { st.color = c; colors.querySelectorAll('i').forEach((x) => x.classList.toggle('on', x === sw)); });
    if (c === st.color) sw.classList.add('on');
    colors.appendChild(sw);
  }
  const micChk = check(t('md.microphone'), true, (v) => { st.micOn = v; });
  const camChk = check(t('md.camera'), false, (v) => { st.camOn = v; openCam(); });
  const bar = h('div', { class: 'rs-bar' }, recBtn, stopBtn, retakeBtn, h('span', { class: 'rs-sep' }), clearCur, clearAll, h('span', { class: 'rs-sep' }), micChk, camChk, h('span', { class: 'rs-sep' }), tools.pen, tools.highlighter, tools.laser, tools.eraser, colors);
  const prevBtn = ibtn('chevronLeft', t('show.prev'), () => go(-1));
  const nextBtn = ibtn('chevronRight', t('show.next'), () => go(1));
  const side = h('div', { class: 'rs-side' }, stateLbl, h('div', { class: 'rs-time' }, h('span', { text: t('md.rs.slideTime') }), slideT, h('span', { text: t('md.rs.totalTime') }), totalT), meter, slideNo, h('div', { class: 'dlg-label', text: t('md.notes') }), notes, h('div', { class: 'rs-nav' }, prevBtn, nextBtn),
    h('div', { class: 'dlg-hint dlg-hint-full', text: t('md.rs.hint') }));
  const body = h('div', {}, h('style', { text: STYLE }), bar, h('div', { class: 'rs-wrap' }, stage, side));
  // package designfile: teleprompter over the stage + camera background controls
  const tp = createTeleprompter({ stage, getState: () => st.state });
  const dfBar = h('div', { class: 'rs-bar df-rs-bar' }, tp.controls);
  body.insertBefore(dfBar, body.children[2]);
  let camFx = null;

  // ── engine (the slides as the audience will see them) ──
  let engine = null;
  const startEngine = () => {
    engine = new ShowEngine(host, doc, (id) => store.mediaUrl(id), { from, interactive: false, recording: true, endBlack: true, labels: { end: t('show.end') } });
    engine.on('state', onState);
    refit();
  };
  const refit = () => { try { engine?.fit(); } catch { /* */ } };
  function onState(s) {
    const slide = doc.slides[s.index];
    slideNo.textContent = s.ended ? t('show.end') : `${t('menu.slide')} ${s.index + 1} / ${doc.slides.length}${s.steps > 1 ? ` · ${t('md.rs.build')} ${s.step}/${s.steps - 1}` : ''}`;
    notes.textContent = slide?.notes || '';
    tp.setText(slide?.notes || '');   // package designfile
    if (st.seg && st.seg.slideId !== slide?.id && !s.ended) { /* handled in go() */ }
  }

  // ── devices ──
  async function openMic() {
    try {
      st.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      st.ac = new AudioContext();
      st.an = st.ac.createAnalyser(); st.an.fftSize = 1024;
      st.ac.createMediaStreamSource(st.mic).connect(st.an);
    } catch { st.mic = null; toast(t('md.micDenied'), { kind: 'error' }); }
  }
  async function openCam() {
    if (!st.camOn) { st.cam?.getTracks().forEach((x) => x.stop()); st.camRaw?.getTracks().forEach((x) => x.stop()); camFx?.destroy(); camFx?.controls.remove(); camFx = null; st.cam = null; st.camRaw = null; camVideo.style.display = 'none'; return; }
    try {
      st.cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } } });
      st.camRaw = st.cam; camFx = createCameraFx(st.camRaw); st.cam = camFx.stream; dfBar.appendChild(camFx.controls);   // package designfile: background blur / replace
      camVideo.srcObject = st.cam; camVideo.play().catch(() => {});
      placeCamVideo();
      camVideo.style.display = '';
      warmUp(st.cam);
    } catch { st.camOn = false; camChk.querySelector('input').checked = false; toast(t('md.cameraDenied'), { kind: 'error' }); }
  }
  function placeCamVideo() {
    const w = st.camera.w * SW;
    Object.assign(camVideo.style, { left: `${st.camera.x * SW}px`, top: `${st.camera.y * H}px`, width: `${w}px`, height: `${w * 0.75}px` });
  }
  camVideo.addEventListener('pointerdown', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const p0 = { x: ev.clientX, y: ev.clientY, cx: st.camera.x, cy: st.camera.y };
    camVideo.setPointerCapture(ev.pointerId);
    const mv = (m) => { st.camera.x = Math.min(1 - st.camera.w, Math.max(0, p0.cx + (m.clientX - p0.x) / SW)); st.camera.y = Math.min(1 - st.camera.w * 0.75 * SW / H, Math.max(0, p0.cy + (m.clientY - p0.y) / H)); placeCamVideo(); };
    const up = () => { camVideo.removeEventListener('pointermove', mv); camVideo.removeEventListener('pointerup', up); };
    camVideo.addEventListener('pointermove', mv); camVideo.addEventListener('pointerup', up);
  });

  // ── segments: one per slide visit while recording ──
  const now = () => performance.now();
  const activeTime = (seg) => (seg ? seg.active + (seg.running ? (now() - seg.t0) / 1000 : 0) : 0);
  function beginSegment() {
    const slide = doc.slides[engine.index];
    if (!slide) return;
    const seg = { slideId: slide.id, active: 0, t0: now(), running: true, steps: [], ink: [], audio: null, video: null, aChunks: [], vChunks: [] };
    if (st.micOn && st.mic) {
      const m = audioMime();
      seg.audio = new MediaRecorder(st.mic, m ? { mimeType: m } : {});
      seg.audio.ondataavailable = (e) => { if (e.data.size) seg.aChunks.push(e.data); };
      seg.audio.start(500);
    }
    if (st.camOn && st.cam) {
      const m = videoMime();
      seg.video = new MediaRecorder(st.cam, m ? { mimeType: m, videoBitsPerSecond: 1_500_000 } : {});
      seg.video.ondataavailable = (e) => { if (e.data.size) seg.vChunks.push(e.data); };
      seg.video.start(1000);
    }
    st.seg = seg;
    clearInk();
  }
  const stopRec = (r) => new Promise((res) => { if (!r || r.state === 'inactive') { res(); return; } r.onstop = () => res(); try { r.requestData(); } catch { /* */ } r.stop(); });
  async function endSegment({ discard = false } = {}) {
    const seg = st.seg;
    if (!seg) return;
    st.seg = null;
    if (seg.running) { seg.active += (now() - seg.t0) / 1000; seg.running = false; }
    await Promise.all([stopRec(seg.audio), stopRec(seg.video)]);
    if (discard || seg.active < 0.3) return;
    st.totalActive += seg.active;
    st.results.set(seg.slideId, {
      audio: seg.aChunks.length ? new Blob(seg.aChunks, { type: base(seg.audio?.mimeType || audioMime()) || 'audio/webm' }) : null,
      video: seg.vChunks.length ? new Blob(seg.vChunks, { type: base(seg.video?.mimeType || videoMime()) || 'video/webm' }) : null,
      duration: Math.round(seg.active * 100) / 100, steps: seg.steps, ink: seg.ink, camera: seg.video ? { ...st.camera } : null,
    });
  }
  function pauseSegment() {
    const seg = st.seg;
    if (!seg || !seg.running) return;
    seg.active += (now() - seg.t0) / 1000; seg.running = false;
    try { seg.audio?.pause(); seg.video?.pause(); } catch { /* */ }
  }
  function resumeSegment() {
    const seg = st.seg;
    if (!seg || seg.running) return;
    seg.t0 = now(); seg.running = true;
    try { seg.audio?.resume(); seg.video?.resume(); } catch { /* */ }
  }

  async function toggleRecord() {
    if (st.state === 'idle') {
      if (st.micOn && !st.mic) await openMic();
      if (engine.ended) await engine.goto(0);
      st.state = 'rec';
      beginSegment();
    } else if (st.state === 'rec') { st.state = 'paused'; pauseSegment(); }
    else if (st.state === 'paused') { st.state = 'rec'; resumeSegment(); }
    sync();
  }
  async function stopAll() {
    if (st.state === 'idle') return;
    st.state = 'idle';
    await endSegment();
    sync();
  }
  async function retake() {
    if (!st.seg) { await engine.goto(engine.index); return; }
    const wasPaused = st.state === 'paused';
    await endSegment({ discard: true });
    await engine.goto(engine.index);
    beginSegment();
    if (wasPaused) { st.state = 'rec'; }
    sync();
  }
  async function go(dir) {
    if (!engine) return;
    const before = engine.index;
    const seg = st.seg;
    if (dir > 0 && seg && engine.step + 1 < engine.steps.length) {
      seg.steps.push(Math.round(activeTime(seg) * 100) / 100);
      await engine.next();
      return;
    }
    if (dir > 0) {
      const last = engine.order ? engine.order.indexOf(engine.index) === engine.order.length - 1 : engine.index >= doc.slides.length - 1;
      if (st.state !== 'idle') await endSegment();
      await engine.next();
      if (last || engine.ended) { if (st.state !== 'idle') { st.state = 'idle'; sync(); } return; }
    } else {
      if (st.state !== 'idle') await endSegment();
      await engine.prev();
    }
    if (st.state !== 'idle' && engine.index !== before) { beginSegment(); if (st.state === 'paused') pauseSegment(); }
    else if (st.state !== 'idle' && !st.seg) beginSegment();
    sync();
  }
  async function clearSlide(all) {
    if (all && !(await confirmBox(t('md.rs.clearAllAsk')))) return;
    const ids = all ? doc.slides.map((s) => s.id) : [doc.slides[engine.index]?.id];
    for (const id of ids) { st.results.set(id, null); }
    store.change(t('md.clearRecording'), (d) => { for (const s of d.slides) if (ids.includes(s.id)) delete s.recording; });
    toast(t('md.rs.cleared'));
  }

  // ── ink / laser on the stage ──
  let inkId = 0;
  const g = ink.getContext('2d');
  const toSlide = (ev) => { const r = ink.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width * doc.size.w, y: (ev.clientY - r.top) / r.height * doc.size.h }; };
  function clearInk() { g.clearRect(0, 0, ink.width, ink.height); if (st.seg) st.seg.inkLive = []; }
  function redraw() { if (st.seg) drawInkAt(g, st.seg.ink, Infinity, doc.size); }
  function setTool(id) {
    st.tool = st.tool === id ? null : id;
    for (const [k, b] of Object.entries(tools)) b.classList.toggle('on', k === st.tool);
    ink.style.cursor = st.tool === 'laser' ? 'none' : st.tool ? 'crosshair' : 'default';
    ink.style.pointerEvents = st.tool ? 'auto' : 'none';
  }
  ink.style.pointerEvents = 'none';
  let laserEv = null, laserLast = 0, scratch = [];
  ink.addEventListener('pointermove', (ev) => {
    if (st.tool !== 'laser') return;
    const p = toSlide(ev);
    const seg = st.seg;
    const tt = activeTime(seg);
    if (seg && st.state === 'rec') {
      if (!laserEv || now() - laserLast > 300) { laserEv = { t: tt, kind: 'laser', color: '#ff2a2a', pts: [] }; seg.ink.push(laserEv); }
      laserEv.pts.push({ x: Math.round(p.x), y: Math.round(p.y), t: Math.round(tt * 100) / 100 });
      laserLast = now();
    }
    // show the dot
    redraw();
    if (!st.seg) g.clearRect(0, 0, ink.width, ink.height);
    for (const s of scratch) drawStroke(s);
    g.save(); g.fillStyle = '#ff2a2a'; g.shadowColor = '#ff2a2a'; g.shadowBlur = 16; g.beginPath(); g.arc(p.x, p.y, 9, 0, Math.PI * 2); g.fill(); g.restore();
  });
  ink.addEventListener('pointerleave', () => { if (st.tool === 'laser') { laserEv = null; redraw(); } });
  function drawStroke(s) {
    g.save(); g.strokeStyle = s.color; g.lineWidth = s.width; g.lineCap = 'round'; g.lineJoin = 'round'; if (s.highlighter) g.globalAlpha = 0.4;
    g.beginPath(); s.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke(); g.restore();
  }
  ink.addEventListener('pointerdown', (ev) => {
    if (!st.tool || st.tool === 'laser') return;
    ev.preventDefault();
    ink.setPointerCapture(ev.pointerId);
    const seg = st.seg;
    const rec = seg && st.state === 'rec';
    if (st.tool === 'eraser') {
      const er = (m) => {
        const p = toSlide(m);
        const list = rec ? seg.ink : scratch;
        for (const s of list) {
          if (s.kind !== 'stroke' || s.erased) continue;
          if (s.pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 18)) {
            s.erased = true;
            if (rec) seg.ink.push({ t: Math.round(activeTime(seg) * 100) / 100, kind: 'erase', id: s.id });
            else scratch.splice(scratch.indexOf(s), 1);
          }
        }
        g.clearRect(0, 0, ink.width, ink.height); redraw(); for (const s of scratch) drawStroke(s);
      };
      er(ev);
      const up = () => { ink.removeEventListener('pointermove', er); ink.removeEventListener('pointerup', up); };
      ink.addEventListener('pointermove', er); ink.addEventListener('pointerup', up);
      return;
    }
    const hl = st.tool === 'highlighter';
    const tt = () => Math.round(activeTime(seg) * 100) / 100;
    const p0 = toSlide(ev);
    const s = { t: rec ? tt() : 0, kind: 'stroke', id: `k${++inkId}`, color: hl ? '#facc15' : st.color, width: hl ? 18 : 5, highlighter: hl, pts: [{ x: Math.round(p0.x), y: Math.round(p0.y), t: rec ? tt() : 0 }] };
    if (rec) seg.ink.push(s); else scratch.push(s);
    const mv = (m) => { const p = toSlide(m); s.pts.push({ x: Math.round(p.x), y: Math.round(p.y), t: rec ? tt() : 0 }); drawStroke(s); };
    const up = () => { ink.removeEventListener('pointermove', mv); ink.removeEventListener('pointerup', up); };
    ink.addEventListener('pointermove', mv); ink.addEventListener('pointerup', up);
  });

  // ── state / clock ──
  function sync() {
    recBtn.innerHTML = `${icon(st.state === 'rec' ? 'pause' : 'record')}<span>${escapeHtml(t(st.state === 'rec' ? 'md.pause' : st.state === 'paused' ? 'md.resume' : 'md.record'))}</span>`;
    recBtn.classList.toggle('rec', st.state !== 'rec');
    stopBtn.disabled = st.state === 'idle';
    stateLbl.textContent = t(`md.rs.${st.state}`);
    stateLbl.classList.toggle('rec', st.state === 'rec');
  }
  const buf = new Float32Array(1024);
  const clock = setInterval(() => {
    slideT.textContent = fmtTime(activeTime(st.seg));
    totalT.textContent = fmtTime(st.totalActive + activeTime(st.seg));
    if (st.an) { st.an.getFloatTimeDomainData(buf); let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v)); meter.firstChild.style.width = `${Math.min(100, Math.round(Math.sqrt(pk) * 110))}%`; }
  }, 100);
  const onKey = (ev) => {
    if (ev.target.closest?.('input, textarea')) return;
    if (['ArrowRight', 'PageDown', ' ', 'Enter', 'n', 'N'].includes(ev.key)) { ev.preventDefault(); go(1); }
    else if (['ArrowLeft', 'PageUp', 'Backspace', 'p', 'P'].includes(ev.key)) { ev.preventDefault(); go(-1); }
  };
  body.addEventListener('keydown', onKey);
  body.tabIndex = 0;

  // ── save on close ──
  async function apply() {
    await endSegment();
    const entries = [...st.results.entries()];
    if (!entries.length) return 0;
    const made = [];
    for (const [slideId, r] of entries) {
      if (!r) continue;
      const rec = { duration: r.duration, steps: r.steps, ink: r.ink.map(({ erased, ...x }) => x), camera: r.camera || undefined };
      if (r.audio?.size) rec.media = store.addMedia(new Uint8Array(await r.audio.arrayBuffer()), r.audio.type || 'audio/webm', `narration-${slideId}.webm`);
      if (r.video?.size) rec.video = store.addMedia(new Uint8Array(await r.video.arrayBuffer()), r.video.type || 'video/webm', `camera-${slideId}.webm`);
      made.push([slideId, normalizeRecording(rec)]);
    }
    if (!made.length) return 0;
    store.change(t('cmd.recordShow'), (d) => {
      for (const [id, rec] of made) { const s = d.slides.find((x) => x.id === id); if (s) s.recording = rec; }
      d.settings.useRecordings = true;
    });
    return made.length;
  }
  const ctx = openDialog({ id: 'record-show', title: t('cmd.recordShow'), icon: 'recordShow', size: 'xl', body, enterSubmits: false,
    buttons: [{ label: t('btn.cancel'), value: 'cancel', left: true }, { label: t('md.rs.save'), primary: true, icon: 'save', value: 'save' }],
    closeValue: 'save',
    onClose: () => { clearInterval(clock); } });
  sync();
  setTimeout(() => {
    startEngine();
    const win = host.ownerDocument.defaultView;
    win?.addEventListener('resize', refit);
    setTimeout(refit, 400); setTimeout(refit, 1200);
    body.focus();
  }, 80);
  openMic();
  const how = await ctx.result;
  let n = 0;
  if (how === 'save') n = await apply();
  else await endSegment({ discard: true });
  engine?.destroy();
  st.mic?.getTracks().forEach((x) => x.stop());
  st.cam?.getTracks().forEach((x) => x.stop());
  st.camRaw?.getTracks().forEach((x) => x.stop()); camFx?.destroy(); tp.destroy();   // package designfile
  st.ac?.close().catch(() => {});
  if (n) toast(t('md.rs.saved', { n }), { kind: 'ok' });
  return n;
}
