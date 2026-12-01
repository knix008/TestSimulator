// Media dialogs (OS windows on the desktop through openDialog): Trim Video / Audio,
// Record Audio, Screen Recording, camera source picker and the Keynote soundtrack.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast, alertBox } from '../editor/dialogs.js';
import { h, numField, check, select, seg, ibtn, range } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { trimRange, SOUNDTRACK_MODES } from './mediaModel.js';
import { fmtTime } from './showMedia.js';
import { cameraStream } from './live.js';
import { locate, setTrim, insertMediaBytes, soundtrackChange, soundtrackAdd } from './mediaOps.js';

const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const STYLE = `
.md-stage{position:relative;background:#000;border-radius:6px;overflow:hidden;display:flex;align-items:center;justify-content:center}
.md-strip{position:relative;height:64px;border-radius:5px;overflow:visible;margin:0 6px;background:#1e293b;cursor:pointer;touch-action:none;user-select:none}
.md-strip canvas{position:absolute;inset:0;width:100%;height:100%}
.md-shade{position:absolute;top:0;bottom:0;background:rgba(0,0,0,.6);pointer-events:none}
.md-h{position:absolute;top:-2px;bottom:-2px;width:12px;margin-left:-6px;border-radius:4px;cursor:ew-resize;box-shadow:0 0 0 2px #fff}
.md-h.s{background:#22c55e}.md-h.e{background:#ef4444}
.md-ph{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#60a5fa;pointer-events:none}
.md-btns{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.md-btns .ibtn{height:30px;padding:0 10px}
.md-btns .ibtn.rec{background:#dc2626;border-color:#dc2626;color:#fff}
.md-meter{flex:1;height:12px;border-radius:6px;background:var(--bg-tertiary);overflow:hidden;min-width:120px}
.md-meter i{display:block;height:100%;width:0;background:linear-gradient(90deg,#22c55e 0 60%,#f59e0b 75%,#ef4444);transition:width .05s}
.md-time{font:600 18px/1 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums;min-width:86px;text-align:right}
.md-list{border:1px solid var(--border);border-radius:5px;min-height:120px;max-height:220px;overflow:auto}
.md-li{display:flex;gap:8px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--border);font-size:12px}
.md-li span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.md-li svg{width:16px;height:16px;flex:none}
.md-cams{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
.md-cam{border:2px solid var(--border);border-radius:6px;overflow:hidden;cursor:pointer;background:#000;position:relative}
.md-cam.on{border-color:var(--accent)}
.md-cam video{width:100%;aspect-ratio:4/3;object-fit:cover;display:block}
.md-cam span{position:absolute;left:0;right:0;bottom:0;padding:3px 6px;background:rgba(0,0,0,.6);color:#fff;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.md-sel{position:absolute;border:2px dashed #facc15;background:rgba(250,204,21,.12);pointer-events:none}
`;
const styleEl = () => h('style', { text: STYLE });

function recorderMime(kind) {
  const list = kind === 'audio' ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'] : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  return list.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}
const baseMime = (m) => (m || '').split(';')[0] || 'application/octet-stream';
const extOf = (m) => (/mp4/.test(m) ? (/audio/.test(m) ? 'm4a' : 'mp4') : /ogg/.test(m) ? 'ogg' : 'webm');

/** Duration of a media blob/URL (MediaRecorder WebM files report Infinity until seeked). */
export function mediaDuration(url, kind = 'audio') {
  return new Promise((res) => {
    const m = document.createElement(kind);
    m.preload = 'metadata';
    m.onloadedmetadata = () => {
      if (Number.isFinite(m.duration)) { res(m.duration); return; }
      m.ontimeupdate = () => { m.ontimeupdate = null; res(Number.isFinite(m.duration) ? m.duration : 0); };
      try { m.currentTime = 1e9; } catch { res(0); }
    };
    m.onerror = () => res(0);
    m.src = url;
  });
}

// ───────── Trim Video / Audio ─────────
export async function trimDialog(id) {
  const e = locate(id)?.el;
  if (!e?.media) return;
  const url = store.mediaUrl(e.media);
  const isAudio = e.kind === 'audio';
  const media = document.createElement(isAudio ? 'audio' : 'video');
  media.preload = 'auto'; media.src = url; media.playsInline = true;
  let dur = await mediaDuration(url, isAudio ? 'audio' : 'video');
  if (!(dur > 0)) dur = 1;
  const r0 = trimRange(e, dur);
  const st = { start: r0.start, end: r0.end };
  const W = 640;
  const stage = h('div', { class: 'md-stage', style: `height:${isAudio ? 90 : 300}px` });
  if (!isAudio) { media.style.cssText = 'max-width:100%;max-height:100%'; stage.appendChild(media); } else stage.append(h('div', { style: 'width:64px;height:64px', html: (await import('./mediaRender.js')).AUDIO_ICON }));
  const strip = h('div', { class: 'md-strip', style: `width:${W}px` });
  const cv = h('canvas', { width: W, height: 64 });
  const shadeL = h('div', { class: 'md-shade', style: 'left:0' }), shadeR = h('div', { class: 'md-shade', style: 'right:0' });
  const hs = h('div', { class: 'md-h s', title: t('md.trimStart') }), he = h('div', { class: 'md-h e', title: t('md.trimEnd') }), ph = h('div', { class: 'md-ph' });
  strip.append(cv, shadeL, shadeR, ph, hs, he);
  const timeLbl = h('span', { class: 'md-time', text: '0:00.0' });
  const sf = numField(st.start, { min: 0, max: dur, step: 0.1, decimals: 2, unit: 's', onChange: (v) => { st.start = Math.min(v, st.end - 0.05); paint(); media.currentTime = st.start; } });
  const ef = numField(st.end, { min: 0, max: dur, step: 0.1, decimals: 2, unit: 's', onChange: (v) => { st.end = Math.max(v, st.start + 0.05); paint(); media.currentTime = Math.max(st.start, st.end - 0.5); } });
  const lenLbl = h('span', { class: 'dlg-unit' });
  const x2t = (x) => Math.min(dur, Math.max(0, (x / W) * dur));
  const t2x = (s) => (s / dur) * W;
  function paint() {
    hs.style.left = `${t2x(st.start)}px`; he.style.left = `${t2x(st.end)}px`;
    shadeL.style.width = `${t2x(st.start)}px`; shadeR.style.width = `${W - t2x(st.end)}px`;
    ph.style.left = `${t2x(media.currentTime || 0)}px`;
    sf.input.value = st.start.toFixed(2); ef.input.value = st.end.toFixed(2);
    lenLbl.textContent = `${t('i.duration')} ${fmtTime(st.end - st.start)}`;
    timeLbl.textContent = fmtTime(media.currentTime || 0);
  }
  const grab = (which) => (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const rect = strip.getBoundingClientRect();
    const tgt = ev.currentTarget;
    tgt.setPointerCapture(ev.pointerId);
    const mv = (m) => {
      const s = x2t(m.clientX - rect.left);
      if (which === 's') st.start = Math.min(s, st.end - 0.05); else st.end = Math.max(s, st.start + 0.05);
      media.currentTime = which === 's' ? st.start : st.end;
      paint();
    };
    const up = () => { tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', up); };
    tgt.addEventListener('pointermove', mv); tgt.addEventListener('pointerup', up);
  };
  hs.addEventListener('pointerdown', grab('s'));
  he.addEventListener('pointerdown', grab('e'));
  strip.addEventListener('pointerdown', (ev) => { const r = strip.getBoundingClientRect(); media.currentTime = x2t(ev.clientX - r.left); paint(); });
  let playing = false;
  const playBtn = ibtn('play', t('md.preview'), () => {
    if (playing) { media.pause(); return; }
    if (media.currentTime < st.start || media.currentTime >= st.end - 0.05) media.currentTime = st.start;
    media.play().catch(() => {});
  });
  media.addEventListener('play', () => { playing = true; playBtn.innerHTML = `${icon('pause')}<span>${escapeHtml(t('md.pause'))}</span>`; });
  media.addEventListener('pause', () => { playing = false; playBtn.innerHTML = `${icon('play')}<span>${escapeHtml(t('md.preview'))}</span>`; });
  const timer = setInterval(() => { if (!media.paused && media.currentTime >= st.end) { media.pause(); media.currentTime = st.end; } paint(); }, 40);
  const step = (d) => () => { media.pause(); media.currentTime = Math.min(dur, Math.max(0, (media.currentTime || 0) + d)); paint(); };
  const body = h('div', { class: 'dlg-form', style: 'width:672px' }, styleEl(), stage, strip,
    h('div', { class: 'md-btns' }, ibtn('chevronLeft', '', step(-1 / 30), { title: t('md.prevFrame') }), playBtn, ibtn('chevronRight', '', step(1 / 30), { title: t('md.nextFrame') }),
      ibtn('trimStart', t('md.setStart'), () => { st.start = Math.min(media.currentTime, st.end - 0.05); paint(); }), ibtn('trimEnd', t('md.setEnd'), () => { st.end = Math.max(media.currentTime, st.start + 0.05); paint(); }), h('span', { style: 'flex:1' }), timeLbl),
    frow(t('md.trimStart'), sf), frow(t('md.trimEnd'), ef, lenLbl));
  paint();
  // filmstrip (video) or waveform (audio) behind the handles
  drawTimeline(cv, url, isAudio, dur).catch(() => {});
  media.addEventListener('loadedmetadata', () => { media.currentTime = st.start; paint(); }, { once: true });
  const ctx = openDialog({ id: 'media-trim', title: t(isAudio ? 'md.trimAudio' : 'md.trimVideo'), icon: 'trim', size: 'l', body,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: t('md.trim'), primary: true, icon: 'trim', action: () => ({ ...st }) }],
    onClose: () => { clearInterval(timer); media.pause(); media.removeAttribute('src'); } });
  const res = await ctx.result;
  if (res) setTrim(id, res.start, res.end >= dur - 0.02 ? null : res.end);
  return res;
}

async function drawTimeline(cv, url, isAudio, dur) {
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  g.fillStyle = '#1e293b'; g.fillRect(0, 0, W, H);
  // waveform (audio, or the sound track of a video)
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
    const audio = await ac.decodeAudioData(buf);
    const ch = audio.getChannelData(0);
    const per = Math.max(1, Math.floor(ch.length / W));
    if (!isAudio) {
      // video: frames first, waveform over the bottom
      await drawFrames(g, url, W, H, dur);
    }
    g.fillStyle = isAudio ? '#60a5fa' : 'rgba(96,165,250,.85)';
    const base = isAudio ? H / 2 : H - 10, amp = isAudio ? H / 2 - 2 : 9;
    for (let x = 0; x < W; x++) {
      let mx = 0;
      for (let i = x * per, n = Math.min(ch.length, i + per); i < n; i += 4) { const v = Math.abs(ch[i]); if (v > mx) mx = v; }
      const hgt = Math.max(1, mx * amp);
      g.fillRect(x, base - hgt, 1, hgt * 2);
    }
  } catch {
    if (!isAudio) await drawFrames(g, url, W, H, dur);
  }
}
async function drawFrames(g, url, W, H, dur) {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.src = url;
  await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 3000); });
  const fw = Math.max(1, Math.round(H * (v.videoWidth || 16) / (v.videoHeight || 9)));
  const n = Math.ceil(W / fw);
  for (let i = 0; i < n; i++) {
    const tm = Math.min(dur - 0.05, ((i + 0.5) / n) * dur);
    await new Promise((r) => { const done = () => { v.removeEventListener('seeked', done); r(); }; v.addEventListener('seeked', done); v.currentTime = Math.max(0, tm); setTimeout(done, 800); });
    try { g.drawImage(v, i * fw, 0, fw, H); } catch { /* */ }
  }
  v.removeAttribute('src');
}

// ───────── Record Audio ─────────
export async function recordAudioDialog() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { alertBox(t('md.noRecorder'), { kind: 'error' }); return; }
  const st = { stream: null, rec: null, chunks: [], blob: null, url: '', t0: 0, acc: 0, state: 'idle', deviceId: '', ac: null, an: null };
  const name = h('input', { type: 'text', value: t('md.recordedSound'), onkeydown: (ev) => ev.stopPropagation() });
  const devSel = select([{ value: '', label: t('md.defaultDevice') }], '', (v) => { st.deviceId = v; openMic(); });
  const meter = h('div', { class: 'md-meter' }, h('i'));
  const time = h('span', { class: 'md-time', text: '0:00.0' });
  const player = h('audio', { controls: true, style: 'width:100%;display:none' });
  const recBtn = ibtn('record', t('md.record'), () => start(), { cls: 'rec' });
  const pauseBtn = ibtn('pause', t('md.pause'), () => pause());
  const stopBtn = ibtn('stop', t('md.stop'), () => stopRec());
  const hint = h('div', { class: 'dlg-hint dlg-hint-full', text: t('md.recordHint') });
  const body = h('div', { class: 'dlg-form' }, styleEl(), frow(t('md.microphone'), devSel), frow(t('md.level'), meter), frow(t('i.name'), name),
    h('div', { class: 'md-btns' }, recBtn, pauseBtn, stopBtn, h('span', { style: 'flex:1' }), time), player, hint);
  const sync = () => {
    pauseBtn.disabled = st.state !== 'rec' && st.state !== 'paused';
    stopBtn.disabled = st.state === 'idle' || st.state === 'done';
    recBtn.disabled = st.state === 'rec' || st.state === 'paused';
    pauseBtn.innerHTML = `${icon(st.state === 'paused' ? 'record' : 'pause')}<span>${escapeHtml(t(st.state === 'paused' ? 'md.resume' : 'md.pause'))}</span>`;
  };
  async function openMic() {
    try {
      st.stream?.getTracks().forEach((x) => x.stop());
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: st.deviceId ? { deviceId: { exact: st.deviceId } } : true });
      st.ac ||= new AudioContext();
      st.an = st.ac.createAnalyser(); st.an.fftSize = 1024;
      st.ac.createMediaStreamSource(st.stream).connect(st.an);
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      if (devSel.options.length <= 1) for (const d of devs) devSel.appendChild(h('option', { value: d.deviceId, text: d.label || d.deviceId.slice(0, 12) }));
    } catch (e) { hint.textContent = `${t('md.micDenied')} (${e.name || e.message})`; }
  }
  const buf = new Float32Array(1024);
  const tick = setInterval(() => {
    if (st.an) { st.an.getFloatTimeDomainData(buf); let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v)); meter.firstChild.style.width = `${Math.min(100, Math.round(Math.sqrt(pk) * 110))}%`; }
    const el = st.acc + (st.state === 'rec' ? (performance.now() - st.t0) / 1000 : 0);
    time.textContent = fmtTime(el);
  }, 50);
  function start() {
    if (!st.stream) return;
    st.chunks = [];
    const mime = recorderMime('audio');
    st.rec = new MediaRecorder(st.stream, mime ? { mimeType: mime } : {});
    st.rec.ondataavailable = (ev) => { if (ev.data.size) st.chunks.push(ev.data); };
    st.rec.onstop = () => {
      st.blob = new Blob(st.chunks, { type: baseMime(st.rec.mimeType || mime) });
      if (st.url) URL.revokeObjectURL(st.url);
      st.url = URL.createObjectURL(st.blob);
      player.src = st.url; player.style.display = '';
      st.state = 'done'; sync();
    };
    st.rec.start(250);
    st.acc = 0; st.t0 = performance.now(); st.state = 'rec'; sync();
  }
  function pause() {
    if (st.state === 'rec') { st.rec.pause(); st.acc += (performance.now() - st.t0) / 1000; st.state = 'paused'; }
    else if (st.state === 'paused') { st.rec.resume(); st.t0 = performance.now(); st.state = 'rec'; }
    sync();
  }
  function stopRec() { if (st.state === 'rec') st.acc += (performance.now() - st.t0) / 1000; if (st.rec && st.rec.state !== 'inactive') st.rec.stop(); }
  sync();
  openMic();
  const ctx = openDialog({ id: 'record-audio', title: t('cmd.recordAudio'), icon: 'mic', size: 'm', body,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'audio', action: async () => {
      if (st.state === 'rec' || st.state === 'paused') { stopRec(); await new Promise((r) => setTimeout(r, 300)); }
      if (!st.blob || !st.blob.size) { toast(t('md.nothingRecorded')); return false; }
      return { blob: st.blob, name: name.value.trim() || t('md.recordedSound') };
    } }],
    onClose: () => { clearInterval(tick); if (st.rec && st.rec.state !== 'inactive') try { st.rec.stop(); } catch { /* */ } st.stream?.getTracks().forEach((x) => x.stop()); st.ac?.close().catch(() => {}); } });
  const res = await ctx.result;
  if (!res) return null;
  const bytes = new Uint8Array(await res.blob.arrayBuffer());
  const el = await insertMediaBytes(bytes, res.blob.type || 'audio/webm', `${res.name}.${extOf(res.blob.type)}`, 'audio');
  return el;
}

// ───────── Screen Recording ─────────
export async function screenRecordingDialog() {
  if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) { alertBox(t('md.noScreenCapture'), { kind: 'error' }); return; }
  const st = { display: null, mic: null, area: null, rec: null, chunks: [], blob: null, state: 'idle', t0: 0, acc: 0, audio: true, micOn: false, pointer: true, timer: 0, draw: 0 };
  const pv = h('video', { muted: true, playsinline: true, autoplay: true, style: 'width:100%;height:100%;object-fit:contain' });
  pv.muted = true;
  const sel = h('div', { class: 'md-sel', style: 'display:none' });
  const stage = h('div', { class: 'md-stage', style: 'height:300px;cursor:crosshair;touch-action:none' }, pv, sel);
  const empty = h('div', { style: 'position:absolute;color:#94a3b8;font-size:13px', text: t('md.chooseScreenHint') });
  stage.appendChild(empty);
  const time = h('span', { class: 'md-time', text: '0:00.0' });
  const result = h('video', { controls: true, style: 'width:100%;max-height:220px;display:none;background:#000' });
  const chooseBtn = ibtn('monitor', t('md.selectScreen'), () => choose());
  const areaBtn = ibtn('crop', t('md.selectArea'), () => { st.selecting = true; toast(t('md.dragArea')); });
  const fullBtn = ibtn('fit', t('md.wholeArea'), () => { st.area = null; sel.style.display = 'none'; });
  const recBtn = ibtn('record', t('md.record'), () => start(), { cls: 'rec' });
  const pauseBtn = ibtn('pause', t('md.pause'), () => pause());
  const stopBtn = ibtn('stop', t('md.stop'), () => stopRec());
  const body = h('div', { class: 'dlg-form', style: 'width:672px' }, styleEl(), stage,
    h('div', { class: 'md-btns' }, chooseBtn, areaBtn, fullBtn, h('span', { style: 'flex:1' }),
      check(t('md.systemAudio'), st.audio, (v) => { st.audio = v; }), check(t('md.microphone'), st.micOn, (v) => { st.micOn = v; }), check(t('md.recordPointer'), st.pointer, (v) => { st.pointer = v; })),
    h('div', { class: 'md-btns' }, recBtn, pauseBtn, stopBtn, h('span', { style: 'flex:1' }), time), result,
    h('div', { class: 'dlg-hint dlg-hint-full', text: t('md.screenHint') }));
  const sync = () => {
    recBtn.disabled = !st.display || st.state === 'rec' || st.state === 'paused';
    pauseBtn.disabled = st.state !== 'rec' && st.state !== 'paused';
    stopBtn.disabled = st.state !== 'rec' && st.state !== 'paused';
    areaBtn.disabled = fullBtn.disabled = !st.display || st.state === 'rec';
    chooseBtn.disabled = st.state === 'rec' || st.state === 'paused';
    pauseBtn.innerHTML = `${icon(st.state === 'paused' ? 'record' : 'pause')}<span>${escapeHtml(t(st.state === 'paused' ? 'md.resume' : 'md.pause'))}</span>`;
  };
  async function choose() {
    try {
      st.display?.getTracks().forEach((x) => x.stop());
      st.display = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: st.pointer ? 'always' : 'never', frameRate: 30 }, audio: st.audio, selfBrowserSurface: 'include', surfaceSwitching: 'include' });
      pv.srcObject = st.display;
      empty.style.display = 'none';
      st.area = null; sel.style.display = 'none';
      st.display.getVideoTracks()[0].addEventListener('ended', () => { if (st.state === 'rec' || st.state === 'paused') stopRec(); });
    } catch (e) { if (e?.name !== 'NotAllowedError') toast(String(e.message || e), { kind: 'error' }); }
    sync();
  }
  // drag a rectangle on the preview: record only that area
  stage.addEventListener('pointerdown', (ev) => {
    if (!st.selecting || !st.display) return;
    ev.preventDefault();
    const vr = videoRect();
    const p0 = { x: ev.clientX, y: ev.clientY };
    stage.setPointerCapture(ev.pointerId);
    const sr = stage.getBoundingClientRect();
    const mv = (m) => {
      const x = Math.max(vr.left, Math.min(p0.x, m.clientX)), y = Math.max(vr.top, Math.min(p0.y, m.clientY));
      const x2 = Math.min(vr.right, Math.max(p0.x, m.clientX)), y2 = Math.min(vr.bottom, Math.max(p0.y, m.clientY));
      Object.assign(sel.style, { display: 'block', left: `${x - sr.left}px`, top: `${y - sr.top}px`, width: `${x2 - x}px`, height: `${y2 - y}px` });
      st.area = { x: (x - vr.left) / vr.width, y: (y - vr.top) / vr.height, w: (x2 - x) / vr.width, h: (y2 - y) / vr.height };
    };
    const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); st.selecting = false; if (st.area && (st.area.w < 0.02 || st.area.h < 0.02)) { st.area = null; sel.style.display = 'none'; } };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  });
  function videoRect() {
    const r = pv.getBoundingClientRect();
    const vw = pv.videoWidth || 16, vh = pv.videoHeight || 9;
    const k = Math.min(r.width / vw, r.height / vh);
    const w = vw * k, hh = vh * k;
    const left = r.left + (r.width - w) / 2, top = r.top + (r.height - hh) / 2;
    return { left, top, width: w, height: hh, right: left + w, bottom: top + hh };
  }
  async function start() {
    if (!st.display) return;
    const tracks = [];
    let video = st.display.getVideoTracks()[0];
    if (st.area) {
      // cropped: copy the area into a canvas and record that
      const vw = pv.videoWidth, vh = pv.videoHeight;
      const a = st.area;
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(vw * a.w / 2) * 2); cv.height = Math.max(2, Math.round(vh * a.h / 2) * 2);
      const g = cv.getContext('2d');
      const cs = cv.captureStream(30);
      st.draw = setInterval(() => { try { g.drawImage(pv, vw * a.x, vh * a.y, vw * a.w, vh * a.h, 0, 0, cv.width, cv.height); } catch { /* */ } }, 1000 / 30);
      video = cs.getVideoTracks()[0];
    }
    tracks.push(video);
    // sound: the screen's audio and / or the microphone, mixed
    const sys = st.audio ? st.display.getAudioTracks() : [];
    if (st.micOn) { try { st.mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { st.mic = null; } }
    const mics = st.mic ? st.mic.getAudioTracks() : [];
    if (sys.length && mics.length) {
      st.ac = new AudioContext();
      const dest = st.ac.createMediaStreamDestination();
      st.ac.createMediaStreamSource(new MediaStream(sys)).connect(dest);
      st.ac.createMediaStreamSource(new MediaStream(mics)).connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    } else tracks.push(...sys, ...mics);
    const mime = recorderMime('video');
    st.chunks = [];
    st.rec = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : {});
    st.rec.ondataavailable = (ev) => { if (ev.data.size) st.chunks.push(ev.data); };
    st.rec.onstop = () => {
      clearInterval(st.draw);
      st.blob = new Blob(st.chunks, { type: baseMime(st.rec.mimeType || mime) });
      result.src = URL.createObjectURL(st.blob); result.style.display = '';
      st.mic?.getTracks().forEach((x) => x.stop()); st.mic = null;
      st.ac?.close().catch(() => {}); st.ac = null;
      st.state = 'done'; sync();
    };
    st.rec.start(1000);
    st.acc = 0; st.t0 = performance.now(); st.state = 'rec'; sync();
  }
  function pause() {
    if (st.state === 'rec') { st.rec.pause(); st.acc += (performance.now() - st.t0) / 1000; st.state = 'paused'; }
    else if (st.state === 'paused') { st.rec.resume(); st.t0 = performance.now(); st.state = 'rec'; }
    sync();
  }
  function stopRec() { if (st.state === 'rec') st.acc += (performance.now() - st.t0) / 1000; if (st.rec && st.rec.state !== 'inactive') { try { st.rec.requestData(); } catch { /* */ } st.rec.stop(); } }
  st.timer = setInterval(() => { time.textContent = fmtTime(st.acc + (st.state === 'rec' ? (performance.now() - st.t0) / 1000 : 0)); }, 100);
  sync();
  const ctx = openDialog({ id: 'screen-record', title: t('cmd.screenRecording'), icon: 'screenRec', size: 'l', body,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'video', action: async () => {
      if (st.state === 'rec' || st.state === 'paused') { stopRec(); await new Promise((r) => setTimeout(r, 500)); }
      if (!st.blob?.size) { toast(t('md.nothingRecorded')); return false; }
      return st.blob;
    } }],
    onClose: () => { clearInterval(st.timer); clearInterval(st.draw); if (st.rec && st.rec.state !== 'inactive') try { st.rec.stop(); } catch { /* */ } st.display?.getTracks().forEach((x) => x.stop()); st.mic?.getTracks().forEach((x) => x.stop()); } });
  const blob = await ctx.result;
  if (!blob) return null;
  return insertMediaBytes(new Uint8Array(await blob.arrayBuffer()), blob.type || 'video/webm', `${t('md.screenRecordingName')}.${extOf(blob.type)}`, 'video');
}

// ───────── Camera source (Cameo / Live Video) ─────────
export async function cameraPicker({ deviceId = '', mirror = true, title } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) { alertBox(t('md.noCamera'), { kind: 'error' }); return null; }
  const st = { deviceId, mirror };
  const grid = h('div', { class: 'md-cams' });
  const hint = h('div', { class: 'dlg-hint dlg-hint-full', text: t('md.cameraHint') });
  const streams = [];
  const body = h('div', { class: 'dlg-form', style: 'width:560px' }, styleEl(), grid, h('div', { class: 'md-btns' }, check(t('md.mirror'), mirror, (v) => { st.mirror = v; grid.querySelectorAll('video').forEach((x) => { x.style.transform = v ? 'scaleX(-1)' : ''; }); })), hint);
  (async () => {
    try {
      const first = await cameraStream('');
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      if (!devs.length) { hint.textContent = t('md.noCamera'); return; }
      if (!st.deviceId) st.deviceId = devs[0].deviceId || '';
      for (const d of devs) {
        const v = h('video', { autoplay: true, playsinline: true, style: mirror ? 'transform:scaleX(-1)' : '' });
        v.muted = true;
        const cell = h('div', { class: `md-cam${d.deviceId === st.deviceId ? ' on' : ''}`, title: d.label }, v, h('span', { text: d.label || `Camera ${grid.children.length + 1}` }));
        cell.addEventListener('click', () => { st.deviceId = d.deviceId; grid.querySelectorAll('.md-cam').forEach((x) => x.classList.toggle('on', x === cell)); });
        grid.appendChild(cell);
        try {
          const s = d.deviceId && first.getVideoTracks()[0]?.getSettings().deviceId !== d.deviceId ? await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: d.deviceId } } }) : first;
          if (s !== first) streams.push(s);
          v.srcObject = s; v.play().catch(() => {});
        } catch { /* busy */ }
      }
    } catch (e) { hint.textContent = `${t('md.cameraDenied')} (${e.name || e.message})`; }
  })();
  const ctx = openDialog({ id: 'camera-pick', title: title || t('cmd.cameraInsert'), icon: 'camera', size: 'l', body,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, icon: 'camera', action: () => ({ ...st }) }],
    onClose: () => { streams.forEach((s) => s.getTracks().forEach((x) => x.stop())); } });
  return ctx.result;
}

// ───────── Soundtrack (Keynote: Document › Soundtrack) ─────────
export function soundtrackDialog() {
  const box = h('div', { class: 'dlg-form', style: 'width:520px' }, styleEl());
  const preview = h('audio', { controls: true, style: 'width:100%' });
  const draw = () => {
    const st = store.doc.soundtrack || { mode: 'off', items: [], volume: 1 };
    box.replaceChildren(styleEl());
    box.append(
      frow(t('md.soundtrackMode'), seg(SOUNDTRACK_MODES.map((m) => ({ value: m, label: t(`md.st.${m}`) })), st.mode, (v) => soundtrackChange(t('md.soundtrack'), (x) => { x.mode = v; }))),
      frow(t('md.volume'), range(Math.round((st.volume ?? 1) * 100), { onChange: (v, o) => { if (!o?.live) soundtrackChange(t('md.volume'), (x) => { x.volume = v / 100; }); } })),
    );
    const list = h('div', { class: 'md-list' });
    if (!st.items.length) list.append(h('div', { class: 'dlg-hint dlg-hint-full', style: 'padding:10px', text: t('md.soundtrackEmpty') }));
    st.items.forEach((id, i) => {
      const name = store.doc.media[id]?.name || id;
      list.append(h('div', { class: 'md-li' }, h('i', { html: icon('audio') }), h('span', { text: `${i + 1}. ${name}` }),
        ibtn('play', '', () => { preview.src = store.mediaUrl(id); preview.play().catch(() => {}); }, { title: t('md.preview') }),
        ibtn('upload', '', () => soundtrackChange(t('md.soundtrack'), (x) => { if (i > 0) [x.items[i - 1], x.items[i]] = [x.items[i], x.items[i - 1]]; }), { title: t('cmd.moveUp') }),
        ibtn('download', '', () => soundtrackChange(t('md.soundtrack'), (x) => { if (i < x.items.length - 1) [x.items[i + 1], x.items[i]] = [x.items[i], x.items[i + 1]]; }), { title: t('cmd.moveDown') }),
        ibtn('trash', '', () => soundtrackChange(t('md.soundtrack'), (x) => { x.items.splice(i, 1); }), { title: t('btn.delete') })));
    });
    box.append(h('div', { class: 'dlg-row dlg-row-top' }, h('label', { class: 'dlg-label', text: t('md.playlist') }), list),
      h('div', { class: 'md-btns' }, ibtn('plus', t('md.addAudio'), () => soundtrackAdd())), preview,
      h('div', { class: 'dlg-hint dlg-hint-full', text: t('md.soundtrackHint') }));
  };
  draw();
  const off = store.on('change', () => { if (box.isConnected) draw(); });
  openDialog({ id: 'soundtrack', title: t('cmd.soundtrack'), icon: 'soundtrack', size: 'm', body: box, buttons: [{ label: t('btn.close'), primary: true, value: true }], onClose: () => { off(); preview.pause(); } });
}
