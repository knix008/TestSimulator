// The Movie Clip Editor's operators that read pictures: following markers, refining them, finding features, and opening a run of
// pictures. They work a frame at a time and let the window breathe; Esc stops them, and what they found by then stays.
import { keepPicture } from '../../core/picturefile.js';
import { clipById, clipFrameAt, clipLength, selectedTracks } from '../../core/clipops.js';
import { newId } from '../../core/doc.js';
import { createMarkerTrack, detectFeatures, followStep, markerAt, referenceFrame, refineMarker, refineReference, solvePlane, trackDefaults } from '../../core/tracktools.js';
import { clipFrame } from '../clipframes.js';
import { t } from '../i18n.js';
import { registerClipFileOps } from './clipfiles.js';
import { registerClipTools } from './cliptools.js';

/** What new markers start with, kept with the clip. */
export const markerDefaults = (clip) => ({ ...trackDefaults(), ...(clip?.trackDefaults ?? {}) });
export const detectSettings = (clip) => ({ threshold: 0.05, distance: 60, margin: 16, count: 100, placement: 'FRAME', ...(clip?.detect ?? {}) });
/** A marker's own copy of the settings that differ from the program's. */
export function newTrack(clip, frame, place) {
  for (const other of [...clip.tracks, ...(clip.planes ?? [])]) other.sel = false;
  const track = createMarkerTrack(clip, frame, place, clip.trackDefaults ?? {});
  track.sel = true;
  return track;
}

let job = null; // The work under way: { stop }.
export const clipBusy = () => Boolean(job);
export const stopClipJob = () => { if (!job) return false; job.stop = true; return true; };
const breathe = () => new Promise((resolve) => { setTimeout(resolve); });

/** Runs `work(job)` unless other work is under way; reports what goes wrong. */
export async function startClipJob(app, work) {
  if (job) return 0;
  const mine = job = { stop: false };
  try { return await work(mine); } catch (error) { app.status(error.message, true); return 0; } finally { job = null; app.invalidate(); }
}

/** Follows markers from the current frame to the clip's end or start, or by one frame. Returns how many markers were added. */
export const trackMarkers = (app, { clip: id = null, backwards = false, action = 'SEQUENCE', all = false } = {}) => startClipJob(app, async (mine) => {
  const { doc } = app;
  const clip = clipById(doc, id);
  if (!clip) return 0;
  const from = clipFrameAt(clip, doc.frame);
  const direction = backwards ? -1 : 1;
  let live = (all ? clip.tracks.filter((x) => !x.hide) : selectedTracks(clip)).filter((x) => !x.lock && markerAt(x, from));
  if (!live.length) { app.status(all || !selectedTracks(clip).length ? t('Add a marker first: click on a feature', '먼저 특징점을 클릭해 마커를 추가하세요') : t('The selected tracks have no marker at this frame, or are locked', '선택한 트랙에 이 프레임의 마커가 없거나 잠겨 있습니다'), true); return 0; }
  // All go on as far as the one with the fewest frames in its limit.
  const limit = Math.min(...live.map((x) => x.frameLimit || Infinity), action === 'STEP' ? 1 : Infinity);
  const end = Math.max(0, Math.min(clipLength(clip) - 1, from + direction * limit));
  const used = new Set(live);
  let added = 0;
  let last = from;
  let shown = performance.now();
  for (let f = from; f !== end && live.length && !mine.stop; f += direction) {
    const pictures = new Map();
    for (const n of new Set([f, f + direction, ...live.map((x) => referenceFrame(x, f, direction))])) pictures.set(n, await clipFrame(clip, n));
    if (app.doc !== doc) return added; // Another document, or an undo, took its place.
    live = live.filter((x) => followStep(x, (n) => pictures.get(n), f, f + direction) != null);
    added += live.length;
    if (live.length) last = f + direction;
    if (performance.now() - shown > 90) {
      app.status(t(`Tracking: frame ${f + 1 + direction} of ${clipLength(clip)}, ${live.length} markers (Esc stops)`, `추적 중: ${clipLength(clip)}프레임 중 ${f + 1 + direction}, 마커 ${live.length}개 (Esc로 중지)`));
      app.setFrame(last + (clip.start ?? 1));
      await breathe();
      if (app.doc !== doc) return added;
      shown = performance.now();
    }
  }
  for (const plane of clip.planes ?? []) if (plane.tracks.some((x) => [...used].some((u) => u.id === x))) solvePlane(clip, plane);
  if (last !== from) app.setFrame(last + (clip.start ?? 1));
  if (added) app.commit(t('Track', '트래킹'));
  app.status(t(`${added} points tracked`, `${added}개 지점을 추적했습니다`));
  return added;
});

/** Lays the selected markers of this frame on what their keyframes show. */
export const refineMarkers = (app, { clip: id = null, backwards = false } = {}) => startClipJob(app, async () => {
  const { doc } = app;
  const clip = clipById(doc, id);
  const frame = clip && clipFrameAt(clip, doc.frame);
  const tracks = selectedTracks(clip).filter((x) => !x.lock && markerAt(x, frame));
  if (!tracks.length) { app.status(t('Select tracks with a marker at this frame', '이 프레임에 마커가 있는 트랙을 선택하세요'), true); return 0; }
  const pictures = new Map([[frame, await clipFrame(clip, frame)]]);
  for (const n of new Set(tracks.map((x) => refineReference(x, frame, backwards)))) if (n != null && !pictures.has(n)) pictures.set(n, await clipFrame(clip, n));
  if (app.doc !== doc) return 0;
  let done = 0;
  for (const x of tracks) if (refineMarker(x, (n) => pictures.get(n), frame, backwards) != null) done++;
  if (done) app.commit(t('Refine Markers', '마커 다듬기'));
  app.status(t(`${done} markers refined`, `마커 ${done}개를 다듬었습니다`), !done);
  return done;
});

export const detectMarkers = (app, props = {}) => startClipJob(app, async () => {
  const { doc } = app;
  const clip = clipById(doc, props.clip);
  if (!clip) return 0;
  const frame = clipFrameAt(clip, doc.frame);
  const picture = await clipFrame(clip, frame);
  if (!picture || app.doc !== doc) return 0;
  const s = { ...detectSettings(clip), ...Object.fromEntries(Object.entries(props).filter(([k, v]) => k !== 'clip' && v != null)) };
  if (s.placement !== 'FRAME' && !clip.areas?.length) { app.status(t('Draw an area over the clip first', '먼저 클립 위에 영역을 그리세요'), true); return 0; }
  const found = detectFeatures(picture, { ...s, areas: clip.areas, taken: clip.tracks.map((x) => markerAt(x, frame)).filter(Boolean) });
  for (const x of clip.tracks) x.sel = false;
  for (const place of found) createMarkerTrack(clip, frame, place, clip.trackDefaults ?? {}).sel = true;
  if (found.length) app.commit(t('Detect Features', '특징점 찾기'));
  app.status(t(`${found.length} features found`, `특징점 ${found.length}개를 찾았습니다`), !found.length);
  return found.length;
});

/** A clip made of pictures in the order of their names' numbers. */
export async function addPictureRun(app, files) {
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const sorted = [...files].sort((a, b) => order.compare(a.name, b.name));
  if (!sorted.length) return null;
  const frames = [];
  let size = null;
  for (const file of sorted) {
    // Files with more than eight bits stay beside their preview; one is read at a time.
    const image = new Image();
    let frame = null;
    try { frame = keepPicture(new Uint8Array(await file.arrayBuffer())); image.src = frame.dataUrl; await image.decode(); } catch { throw new Error(`${file.name}: ${t('this picture cannot be read', '읽을 수 없는 이미지입니다')}`); }
    size ??= [image.naturalWidth, image.naturalHeight];
    if (image.naturalWidth !== size[0] || image.naturalHeight !== size[1]) throw new Error(`${file.name}: ${t('the pictures of a run must have one size', '연속 이미지는 크기가 모두 같아야 합니다')}`);
    frames.push({ name: file.name, ...frame });
  }
  const clip = { id: newId('clip'), name: sorted[0].name.replace(/[\s._-]*\d*\.[^.]+$/, '') || sorted[0].name, kind: 'IMAGES', frames, width: size[0], height: size[1], fps: app.doc.fps, start: 1, tracks: [] };
  (app.doc.clips ??= []).push(clip);
  app.doc.activeClip = clip.id;
  app.commit(t('Open Image Sequence', '연속 이미지 열기'));
  return clip;
}

export function registerClipUiOps(app, register) {
  registerClipTools(app, register);
  registerClipFileOps(app, register);
  const clipHere = (ctx) => Boolean(clipById(ctx.doc));
  const marked = (ctx) => selectedTracks(clipById(ctx.doc)).length > 0;
  const CLIP = { name: 'clip', type: 'string', def: null, hidden: true };
  const flag = (name, en, ko) => ({ name, en, ko, type: 'bool', def: false });
  const number = (name, en, ko, min, max, step) => ({ name, en, ko, type: step >= 1 ? 'int' : 'number', def: null, min, max, step });
  register({ id: 'clip.track_markers', en: 'Track Markers', ko: '마커 추적', icon: 'next', undo: false, poll: (ctx) => Boolean(clipById(ctx.doc)?.tracks?.length), props: [CLIP, flag('backwards', 'Backwards', '거꾸로'), { name: 'action', en: 'Action', ko: '동작', type: 'enum', def: 'SEQUENCE', options: ['SEQUENCE', 'STEP'] }, flag('all', 'All Tracks', '모든 트랙')], exec: (ctx, p) => { trackMarkers(app, p); } });
  register({ id: 'clip.refine_markers', en: 'Refine Markers', ko: '마커 다듬기', icon: 'snap', undo: false, poll: marked, props: [CLIP, flag('backwards', 'Backwards', '거꾸로')], exec: (ctx, p) => { refineMarkers(app, p); } });
  register({ id: 'clip.detect_features', en: 'Detect Features', ko: '특징점 찾기', icon: 'search', undo: false, poll: clipHere, props: [CLIP, number('threshold', 'Threshold', '임계값', 0.001, 1, 0.01), number('distance', 'Distance', '거리', 1, 10000, 1), number('margin', 'Margin', '여백', 0, 10000, 1), number('count', 'Count', '개수', 1, 1000, 1), { name: 'placement', en: 'Where', ko: '위치', type: 'enum', def: null, options: ['FRAME', 'INSIDE', 'OUTSIDE'] }], exec: (ctx, p) => { detectMarkers(app, p); } });
  register({ id: 'clip.open_sequence', en: 'Open Image Sequence...', ko: '연속 이미지 열기...', icon: 'ed-image', undo: false, exec: () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.png,.jpg,.jpeg,.webp,.bmp,.exr,.hdr,.tif,.tiff,.tga' });
    input.onchange = () => addPictureRun(app, input.files).catch((error) => app.showError(t('Could not open the pictures', '이미지를 열 수 없습니다'), error?.message ?? error));
    input.click();
  } });
}
