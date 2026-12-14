// Live recording of a running slide show with its TTS narration (package tts): the show's
// screen (getDisplayMedia — the user picks this window / tab; tests hand in a stream through
// window.__msmTtsCaptureStream) plus the narration audio track, into MediaRecorder (MP4 / H.264
// when the recorder can, else WebM). Stopped from the show menu or when the show ends; the file
// is then saved (desktop: save dialog; web: download).
import * as P from '../io/platform.js';
import { pickRecorderMime } from '../designfile/videoFormat.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let rec = null;   // { mr, chunks, stream, engine, mime, started }

export const liveRecording = () => !!rec;

export async function startLiveRecording(engine, { video = null } = {}) {
  if (rec) return false;
  const narr = engine.narrator;
  if (video) { /* captured before the show started (web: the click's user activation) */ }
  else if (typeof window.__msmTtsCaptureStream === 'function') video = await window.__msmTtsCaptureStream();
  else {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('screen capture is not available');
    video = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
  }
  const tracks = [...video.getVideoTracks()];
  if (narr) for (const tr of narr.player.stream().getAudioTracks()) tracks.push(tr);
  const stream = new MediaStream(tracks);
  const mime = pickRecorderMime('video', true) || '';
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : {});
  const chunks = [];
  mr.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  // H.264's first encoder start takes a moment: record without a timeslice and let it warm up
  mr.start();
  rec = { mr, chunks, stream, video, engine, mime: mr.mimeType || mime || 'video/webm', started: performance.now() };
  await sleep(300);
  video.getVideoTracks()[0]?.addEventListener('ended', () => { stopLiveRecording(); });
  engine.emit('ttsRecord', { on: true });
  return true;
}

/** Stop, then save the video. → { bytes, mime, name, seconds } (null when nothing was recording). */
export async function stopLiveRecording({ save = true } = {}) {
  const r = rec;
  if (!r) return null;
  rec = null;
  const done = new Promise((res) => { r.mr.onstop = res; });
  try { r.mr.state !== 'inactive' && r.mr.stop(); } catch { /* */ }
  await Promise.race([done, sleep(4000)]);
  r.video.getTracks().forEach((t) => t.stop());
  const blob = new Blob(r.chunks, { type: r.mime });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const ext = /mp4/.test(r.mime) ? 'mp4' : 'webm';
  const title = String(r.engine.doc?.title || 'slideshow').replace(/[\\/:*?"<>|]+/g, '_');
  const name = `${title}-narrated.${ext}`;
  const out = { bytes, mime: r.mime.split(';')[0], name, seconds: (performance.now() - r.started) / 1000 };
  try { r.engine.emit('ttsRecord', { on: false, ...out, bytes: undefined }); } catch { /* */ }
  if (typeof window.__msmTtsRecorded === 'function') { window.__msmTtsRecorded(out); return out; }   // tests
  if (save && bytes.length) {
    const target = await P.pickSavePath(name, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (target) await P.writeFile(target, bytes, out.mime);
  }
  return out;
}
