// Giving movie clips the files they came without: looked for by themselves where the clip says they are, or chosen by the user. Tracks, solves and
// everything else made on the clip stay.
import { clipById, clipsOf } from '../../core/clipops.js';
import { CLIP_MOVIES, CLIP_PICTURES, clipFolders, endOf, isMovieFile, missingFiles, placeFiles, resizeClip, wantedNames } from '../../core/clipfiles.js';
import { fromBytes, toBytes } from '../../core/bytes64.js';
import { keepPicture } from '../../core/picturefile.js';
import { paceOf } from '../../core/stripfiles.js';
import { wholeClip } from '../../core/trackobjects.js';
import { invoke, isTauri } from '../../platform/native.js';
import { forgetClip } from '../clipframes.js';
import { pickFiles } from '../imagefiles.js';
import { t } from '../i18n.js';
import { clipIndex } from '../stripframes.js';

async function readMovie(clip, { name, bytes }) {
  const type = endOf(name);
  const dataUrl = `data:video/${type === 'mov' ? 'quicktime' : type === 'mkv' ? 'x-matroska' : type};base64,${toBytes(bytes)}`;
  const video = Object.assign(document.createElement('video'), { preload: 'auto' });
  await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error(`${name}: ${t('this video cannot be read here', '이 영상은 여기에서 읽을 수 없습니다')}`)); video.src = dataUrl; });
  forgetClip(clip);
  resizeClip(clip, video.videoWidth, video.videoHeight);
  delete clip.frames;
  Object.assign(clip, { kind: 'VIDEO', dataUrl, length: Math.max(1, Math.floor(video.duration * clip.fps)) });
  // Markers count the movie's own frames.
  const index = await clipIndex(clip).ready;
  const pace = index && paceOf(index);
  if (pace) Object.assign(clip, { fps: pace, length: Math.max(1, Math.round(index.end * pace)) });
  return 1;
}
async function readPictures(clip, files) {
  const sorted = files.filter((f) => CLIP_PICTURES.includes(endOf(f.name)));
  if (clip.kind === 'VIDEO') { delete clip.dataUrl; Object.assign(clip, { kind: 'IMAGES', frames: Array.from({ length: Math.max(1, sorted.length) }, () => ({ name: '' })) }); delete clip.length; }
  const read = [];
  let size = null;
  for (const [n, i] of placeFiles(clip, sorted.map((f) => f.name))) {
    const { name, bytes } = sorted[i];
    const image = new Image();
    let frame;
    try { frame = keepPicture(bytes); image.src = frame.dataUrl; await image.decode(); } catch { throw new Error(`${name}: ${t('this picture cannot be read', '읽을 수 없는 이미지입니다')}`); }
    size ??= [image.naturalWidth, image.naturalHeight];
    if (image.naturalWidth !== size[0] || image.naturalHeight !== size[1]) throw new Error(`${name}: ${t('the pictures of a run must have one size', '연속 이미지는 크기가 모두 같아야 합니다')}`);
    read.push([n, { name, ...frame }]);
  }
  if (!read.length) return 0;
  forgetClip(clip);
  resizeClip(clip, ...size);
  for (const [n, frame] of read) clip.frames[n] = frame;
  return read.length;
}
/** Puts files in a clip's frames: [{ name, bytes }]. Returns how many were used. */
export async function giveClipFiles(clip, files) {
  const movie = files.find((f) => isMovieFile(f.name));
  const count = movie ? await readMovie(clip, movie) : await readPictures(clip, files);
  if (!missingFiles(clip)) delete clip.missing;
  return count;
}

/** What is there of a clip's files in a folder. A run that lacks its first files is taken to be elsewhere. */
async function readFolder(clip, folder) {
  const out = [];
  let missed = 0;
  for (const name of wantedNames(clip)) {
    if (![...CLIP_PICTURES, ...CLIP_MOVIES].includes(endOf(name))) continue;
    try { out.push({ name, bytes: fromBytes(await invoke('read_base64_file', { path: folder + name })) }); } catch { missed++; }
    if (!out.length && missed > 2) break;
  }
  return out;
}
const label = () => t('Find Clip Files', '클립 파일 찾기');
/** Looks for the files of clips that were just read from a file at `path`; those not found are named, and wait for the user. */
export async function findClipFiles(app, clips, path = null) {
  const open = clips.map(wholeClip).filter((c) => missingFiles(c));
  if (!open.length) return;
  let found = 0;
  if (isTauri) for (const clip of open) for (const folder of clipFolders(clip, path)) {
    if (!missingFiles(clip)) break;
    const files = await readFolder(clip, folder);
    if (files.length) found += await giveClipFiles(clip, files).catch((error) => { app.log(String(error?.message ?? error), 'warning'); return 0; });
  }
  if (found) app.commit(label());
  const left = open.filter((c) => missingFiles(c)).map((c) => `${c.name} (${c.missing})`);
  if (!left.length) return;
  const text = t(`Clips without their files: ${left.join(', ')}. Choose them in the Movie Clip Editor: Clip > Find Files.`, `파일이 없는 클립: ${left.join(', ')}. 무비 클립 에디터의 클립 > 파일 찾기에서 고르세요.`);
  app.log(text, 'warning');
  app.status(text, true);
}
/** Lets the user choose a clip's files. On the desktop one is enough: the others are taken from the same folder. */
export async function chooseClipFiles(app, clip) {
  let files = await pickFiles([...CLIP_PICTURES, ...CLIP_MOVIES]);
  if (!files.length || !app.doc.clips.includes(clip)) return 0;
  const { path } = files[0];
  if (path && files.length === 1 && !isMovieFile(files[0].name) && clip.kind === 'IMAGES' && clip.frames.length > 1) {
    const more = await readFolder(clip, path.slice(0, path.length - files[0].name.length));
    if (more.length) files = more;
  }
  const count = await giveClipFiles(clip, files);
  if (count) { app.commit(label()); app.status(t(`${count} files found`, `파일 ${count}개를 찾았습니다`)); }
  return count;
}

export function registerClipFileOps(app, register) {
  register({ id: 'clip.find_files', en: 'Find Files...', ko: '파일 찾기...', icon: 'open', undo: false, poll: (ctx) => clipsOf(ctx.doc).some((c) => missingFiles(c)), props: [{ name: 'clip', type: 'string', def: null, hidden: true }], exec: (ctx, p) => {
    const chosen = wholeClip(clipById(ctx.doc, p.clip));
    const clip = missingFiles(chosen) ? chosen : ctx.doc.clips.find((c) => missingFiles(c));
    chooseClipFiles(app, clip).catch((error) => app.showError(t('Could not open the files', '파일을 열 수 없습니다'), error?.message ?? error));
  } });
}
