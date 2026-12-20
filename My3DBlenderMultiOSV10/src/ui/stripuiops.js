// Sequencer operators that need files or the screen: adding movies, sounds and images, proxies, and everything the sequence is written out as.
import { openSequence, sequenceOf, modernize } from '../core/stripops.js';
import { selectedStrips } from '../core/stripedit.js';
import { PROXY_SIZES, defaultProxy, proxySource } from '../core/stripproxy.js';
import { paceOf } from '../core/stripfiles.js';
import { getOp } from '../core/ops.js';
import { newId } from '../core/doc.js';
import { isTauri, invoke, saveBlobFile, saveTextFile } from '../platform/native.js';
import { progressDialog, showError } from './dialogs.js';
import { t } from './i18n.js';
import { addPictureRun } from './editors/cliptrack.js';
import { saveSequence } from './physicsui.js';
import { clipHasSound } from './sound.js';
import { clipIndex } from './stripframes.js';
import { createStripOutput } from './stripoutput.js';
import { registerStripSoundOps } from './stripsoundops.js';
import { registerStripSourceOps } from './stripsourceops.js';
import { registerStripViewOps } from './stripviewops.js';

export const MOVIES = ['mp4', 'webm', 'mov', 'mkv'];
export const SOUNDS = ['mp3', 'wav', 'ogg', 'flac', 'm4a'];
export const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp'];
export const extensionOf = (name) => name.split('.').pop().toLowerCase();

/** Files the user picks: [{ name, bytes }], in the order of their names. */
export async function pickFiles(extensions, multiple = true) {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const paths = [await open({ multiple, filters: [{ name: extensions.join(', ').toUpperCase(), extensions }] })].flat().filter(Boolean);
    const files = [];
    for (const path of paths) files.push({ name: path.split(/[\\/]/).pop(), bytes: Uint8Array.from(atob(await invoke('read_base64_file', { path })), (c) => c.charCodeAt(0)) });
    return inOrder(files);
  }
  return new Promise((resolve, reject) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: extensions.map((e) => `.${e}`).join(',') });
    input.onchange = () => Promise.all([...input.files].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))).then((files) => resolve(inOrder(files)), reject);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const inOrder = (files) => files.sort((a, b) => order.compare(a.name, b.name));
export const asDataUrl = (bytes, type) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(new Blob([bytes], { type })); });

export function registerStripUiOps(app, register) {
  const out = app.sequenceOutput = createStripOutput(app);
  app.exportSequenceVideo = (options) => out.video(options);
  const base = () => (app.projectName ?? 'untitled').replace(/\.[^.]+$/, '');
  const any = () => (app.doc.sequence?.strips?.length ?? 0) > 0;
  const picked = () => selectedStrips(openSequence(app.doc));
  const fail = (en, ko) => (error) => showError(t(en, ko), error?.message ?? error);
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id: `sequencer.${id}`, en, ko, icon, undo: false, poll, props, exec });
  // Where strips go is said as for any other strip.
  const WHERE = ['frame_start', 'channel', 'replace_sel', 'overlap', 'skip_locked_or_muted_channels', 'overlap_shuffle_override'];
  app.ctx.overlapMode = () => app.editorsOf('sequencer')[0]?.api.state.overlap ?? 'SHUFFLE';
  const AT = getOp('sequencer.strip_add').props.filter((p) => WHERE.includes(p.name));
  const HOW = ['fit_method', 'set_view_transform', 'adjust_playback_rate', 'mono'];
  const place = (p = {}) => Object.fromEntries([...WHERE, ...HOW].filter((k) => p[k] != null && !(k === 'channel' && !p[k])).map((k) => [k, p[k]]));
  /** Adds a strip through the operator and gives it back. */
  const addOne = (props) => { const seq = openSequence(app.doc); const before = new Set(seq.strips); app.op('sequencer.strip_add', props); return seq.strips.find((s) => !before.has(s) && s.type === props.type) ?? null; };
  const seconds = (dataUrl) => new Promise((resolve) => { const a = new Audio(); a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? a.duration : 4); a.onerror = () => resolve(4); a.src = dataUrl; });

  /** A movie file as a clip of the document, with the pace its pictures were made at. */
  async function movieClip({ name, bytes }) {
    const clip = await app.addClipFile(name, bytes);
    const index = await clipIndex(clip).ready;
    const pace = index && paceOf(index);
    if (pace) { clip.fps = pace; clip.length = Math.max(1, Math.round(index.end * pace)); }
    return clip;
  }
  /** A sound file as a clip of the document; `mono`: its channels are heard as one. */
  async function soundClip({ name, bytes }, { mono = false } = {}) {
    const clip = { id: newId('clip'), name, kind: 'SOUND', dataUrl: await asDataUrl(bytes, `audio/${extensionOf(name)}`), tracks: [], ...(mono ? { mono: true } : {}) };
    clip.seconds = await seconds(clip.dataUrl);
    (app.doc.clips ??= []).push(clip);
    return clip;
  }
  const pictureType = (name) => `image/${extensionOf(name).replace('jpg', 'jpeg')}`;
  async function picture({ name, bytes }) {
    const image = { id: newId('img'), name, dataUrl: await asDataUrl(bytes, pictureType(name)) };
    app.doc.images.push(image);
    return image;
  }
  /** Several pictures as one clip. `gaps`: numbers that are missing between them get an empty picture, so that the others keep their time. */
  async function pictureRun(files, gaps = false) {
    const list = files.map((f) => new File([f.bytes], f.name, { type: pictureType(f.name) }));
    if (gaps) {
      const number = (name) => Number(/(\d+)\.[^.]+$/.exec(name)?.[1] ?? NaN);
      const size = await createImageBitmap(list[0]);
      const empty = await new Promise((resolve) => { Object.assign(document.createElement('canvas'), { width: size.width, height: size.height }).toBlob(resolve, 'image/png'); });
      const [first, last] = [number(files[0].name), number(files.at(-1).name)];
      const there = new Set(files.map((f) => number(f.name)));
      if (last - first < 100000) for (let n = first; n < last; n++) if (!there.has(n)) list.push(new File([empty], files[0].name.replace(/\d+(\.[^.]+)$/, `${String(n).padStart(/(\d+)\.[^.]+$/.exec(files[0].name)[1].length, '0')}.png`), { type: 'image/png' }));
    }
    return addPictureRun(app, list);
  }
  app.stripSources = { movieClip, soundClip, picture, pictureRun };

  const isFirst = () => !openSequence(app.doc).strips.some((s) => s.type === 'MOVIE');
  const movieStrip = async (clip, p = {}) => {
    // The first movie sets the pace of the scene.
    if (p.use_framerate && clip.fps && clip.kind !== 'IMAGES' && isFirst()) app.doc.fps = clip.fps;
    return addOne({ type: 'MOVIE', source: clip.id, sound: p.sound !== false && await clipHasSound(clip), ...place(p) });
  };
  const soundStrip = async (clip, p = {}) => addOne({ type: 'SOUND', source: clip.id, length: Math.max(1, Math.round((clip.seconds ?? await seconds(clip.dataUrl)) * (app.doc.fps || 24))), ...place(p) });
  const addMovie = async (file, p) => movieStrip(await movieClip(file), p);
  const addSound = async (file, p) => soundStrip(await soundClip(file), p);
  async function addImages(files, p = {}) {
    const length = p.frame_end > (p.frame_start ?? app.doc.frame) ? p.frame_end - (p.frame_start ?? app.doc.frame) : 0;
    if (files.length > 1) { const clip = await pictureRun(files, p.use_placeholders); return clip && addOne({ type: 'MOVIE', source: clip.id, sound: false, ...place(p) }); }
    return addOne({ type: 'IMAGE', source: (await picture(files[0])).id, ...(length ? { length } : {}), ...place(p) });
  }
  /** A dropped file as a strip of its kind; null when it is of none. */
  app.addStripFile = async (file, at) => {
    const ext = extensionOf(file.name);
    const from = { ...at, ...(at?.start == null ? {} : { frame_start: at.start }) };
    if (MOVIES.includes(ext)) return addMovie(file, from);
    if (SOUNDS.includes(ext)) return addSound(file, from);
    if (PICTURES.includes(ext)) return addImages([file], from);
    app.status(t(`${file.name} cannot become a strip`, `${file.name} 은(는) 스트립으로 만들 수 없습니다`), true);
    return null;
  };
  /** Adds what `source` names (for scripts), or the files the user picks, one after the other. */
  const oneByOne = (id, en, ko, icon, files, kind, make, props, fails) => op(id, en, ko, icon, () => true, (_, p) => {
    const row = async (list) => { let at = p; for (const f of list) { const s = await make(f, at); if (s) at = { ...at, frame_start: s.start + s.length }; } };
    if (p.source) {
      const known = (app.doc.clips ?? []).find((c) => (c.id === p.source || c.name === p.source) && (c.kind === 'SOUND') === (kind === 'SOUND'));
      if (!known) throw new Error('There is nothing of that kind to show');
      row([known]);
      return;
    }
    pickFiles(files).then(row).catch(fail(...fails));
  }, [{ name: 'source', type: 'string', def: null, hidden: true }, ...AT, ...props]);
  const flag = (name, en, ko, def) => ({ name, en, ko, type: 'bool', def });
  const FIT = { name: 'fit_method', en: 'Fit', ko: '맞춤', type: 'enum', def: 'FIT', options: ['FIT', 'FILL', 'STRETCH', 'ORIGINAL'] };
  // The sequence shows its strips without the view transform, so it is left as it is unless asked.
  const VIEW = flag('set_view_transform', 'Set View Transform', '뷰 변환을 표준으로', false);
  const file = (f) => Boolean(f.bytes);
  oneByOne('movie_strip_add', 'Add Movie Strip...', '동영상 스트립 추가...', 'video', MOVIES, 'MOVIE', (f, p) => (file(f) ? addMovie(f, p) : movieStrip(f, p)), [FIT, VIEW, flag('adjust_playback_rate', 'Adjust Playback Rate', '재생 속도 맞추기', true), flag('sound', 'Sound', '소리', true), flag('use_framerate', 'Set Scene Frame Rate', '장면 프레임 속도 맞추기', true)], ['Could not add the movie', '동영상을 추가할 수 없습니다']);
  oneByOne('sound_strip_add', 'Add Sound Strip...', '소리 스트립 추가...', 'sound', SOUNDS, 'SOUND', (f, p) => (file(f) ? addSound(f, p) : soundStrip(f, p)), [flag('mono', 'Mono', '모노', false)], ['Could not add the sound', '소리를 추가할 수 없습니다']);
  op('image_strip_add', 'Add Image or Image Sequence...', '이미지·연속 이미지 추가...', 'image', () => true, (_, p) => {
    if (p.source) { const length = p.frame_end > (p.frame_start ?? app.doc.frame) ? p.frame_end - (p.frame_start ?? app.doc.frame) : 0; if (!app.op('sequencer.strip_add', { type: 'IMAGE', source: p.source, ...(length ? { length } : {}), ...place(p) })) return 'CANCELLED'; return undefined; }
    pickFiles(PICTURES).then((files) => files.length && addImages(files, p)).catch(fail('Could not add the image', '이미지를 추가할 수 없습니다'));
    return undefined;
  }, [{ name: 'source', type: 'string', def: null, hidden: true }, ...AT, { name: 'frame_end', type: 'int', def: 0, hidden: true }, FIT, VIEW, flag('use_placeholders', 'Use Placeholders', '빠진 번호는 빈 그림으로', false)]);
  op('change_font', 'Load Font File for Text Strips...', '텍스트 스트립 글꼴 파일 열기...', 'text', () => picked().some((s) => s.type === 'TEXT'), () => {
    pickFiles(['ttf', 'otf', 'ttc'], false).then(([file]) => {
      if (!file) return;
      const name = file.name.replace(/\.[^.]+$/, '');
      app.loadFontFile(name, file.bytes);
      for (const s of picked()) if (s.type === 'TEXT') modernize(s).font = name;
      app.commit(t('Font', '글꼴'));
    }).catch(fail('Could not read the font', '글꼴을 읽을 수 없습니다'));
  });

  // ─────────────── proxies
  const proxied = () => picked().some(proxySource);
  op('enable_proxies', 'Set Up Proxies...', '프록시 설정...', 'proxy', proxied, (_, p) => {
    const sizes = PROXY_SIZES.filter((n) => p[`proxy_${n}`]);
    for (const s of picked()) if (proxySource(s)) Object.assign(modernize(s), { useProxy: sizes.length > 0, proxy: { ...defaultProxy(), ...s.proxy, sizes, overwrite: p.overwrite } });
    app.commit(t('Set Up Proxies', '프록시 설정'));
  }, [...PROXY_SIZES.map((n) => ({ name: `proxy_${n}`, en: `${n}%`, ko: `${n}%`, type: 'bool', def: false })), { name: 'overwrite', en: 'Overwrite', ko: '덮어쓰기', type: 'bool', def: false }]);
  let job = null;
  op('rebuild_proxy', 'Build Proxies', '프록시 만들기', 'proxy', () => proxied() && !job, () => {
    const list = picked().filter(proxySource);
    const mine = job = { cancelled: false, done: 0, total: list.length, part: 0 };
    app.proxyJob = mine;
    // Goes on behind everything else; the state shows in the status bar.
    (async () => {
      let files = 0;
      for (const s of list) {
        files += await out.frames.buildProxy(s, { isCancelled: () => mine.cancelled, onProgress: (k) => { mine.part = k; app.status(t(`Building proxies: ${Math.round(((mine.done + k) / mine.total) * 100)} %`, `프록시 만드는 중: ${Math.round(((mine.done + k) / mine.total) * 100)} %`)); } });
        mine.done++;
        if (mine.cancelled) break;
      }
      app.status(mine.cancelled ? t('Building proxies was stopped', '프록시 만들기를 멈췄습니다') : t(`${files} proxy files written`, `프록시 파일 ${files}개를 썼습니다`));
      mine.files = files;
      return files;
    })().catch(fail('Could not build the proxies', '프록시를 만들 수 없습니다')).finally(() => { mine.finished = true; job = null; for (const e of app.editorsOf('sequencer')) e.api.refresh(); });
  });
  op('proxy_cancel', 'Stop Building Proxies', '프록시 만들기 멈추기', 'close', () => Boolean(job), () => { job.cancelled = true; });
  op('refresh_all', 'Clear the Cache', '캐시 비우기', 'refresh', () => true, () => { out.frames.forget(); for (const e of app.editorsOf('sequencer')) { e.api.clearCache(); e.api.refresh(); } });

  // ─────────────── files
  const RANGE = { name: 'range', en: 'Range', ko: '범위', type: 'enum', def: 'STRIPS', options: ['STRIPS', 'SCENE', 'PREVIEW'] };
  const said = (target) => { if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`)); };
  const during = (title, work) => { let cancelled = false; const dialog = progressDialog(title, () => { cancelled = true; }); return work(dialog, () => cancelled).finally(() => dialog.close()); };
  op('export_video', 'Export Video', '동영상 내보내기', 'export', any, (_, p) => {
    during(t('Exporting video', '동영상 내보내는 중'), async (dialog, isCancelled) => {
      const video = await app.exportSequenceVideo({ range: p.range, onProgress: (k, text) => dialog.set(k, text), isCancelled });
      if (!video) return;
      if (video.fellBack) app.log(t(`Saved as AVI instead of MP4: ${video.problems.join('; ') || 'there is no video encoder here'}`, `MP4 대신 AVI로 저장합니다: ${video.problems.join('; ') || '영상 인코더가 없습니다'}`), 'warning');
      said(await saveBlobFile(`${base()}.${video.extension}`, video.blob, [{ name: video.extension.toUpperCase(), extensions: [video.extension] }]));
    }).catch(fail('Could not export the video', '동영상을 내보낼 수 없습니다'));
  }, [RANGE]);
  op('export_frames', 'Export Pictures', '그림으로 내보내기', 'image', any, (_, p) => {
    const type = p.format === 'JPEG' ? 'image/jpeg' : 'image/png';
    const files = [];
    during(t('Exporting pictures', '그림 내보내는 중'), async (dialog, isCancelled) => out.each({ range: p.range, step: p.step, isCancelled, onProgress: (k, f) => dialog.set(k, t(`Frame ${f}`, `프레임 ${f}`)), onFrame: async (f, r) => {
      const blob = await new Promise((resolve) => { out.toCanvas(r).toBlob(resolve, type, 0.92); });
      files.push({ name: `${base()}_${String(f).padStart(4, '0')}.${p.format === 'JPEG' ? 'jpg' : 'png'}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
    } })).then((done) => (done ? saveSequence(files, `${base()}_frames`) : null)).then(said).catch(fail('Could not export the pictures', '그림을 내보낼 수 없습니다'));
  }, [RANGE, { name: 'format', en: 'Format', ko: '형식', type: 'enum', def: 'PNG', options: ['PNG', 'JPEG'] }, { name: 'step', en: 'Step', ko: '간격', type: 'int', def: 1, min: 1, max: 100, step: 1 }]);
  op('export_subtitles', 'Export Subtitles', '자막 내보내기', 'text', () => (sequenceOf(app.doc).strips).some((s) => s.type === 'TEXT' || s.type === 'META'), (_, p) => {
    const text = out.subtitles(p.range);
    if (!text) { showError(t('Could not export the subtitles', '자막을 내보낼 수 없습니다'), t('There is no text strip', '텍스트 스트립이 없습니다')); return; }
    saveTextFile(`${base()}.srt`, text, [{ name: 'SubRip', extensions: ['srt'] }]).then(said).catch(fail('Could not export the subtitles', '자막을 내보낼 수 없습니다'));
  }, [RANGE]);
  registerStripSoundOps(app, register, { out, base, said, during, fail, RANGE });
  registerStripSourceOps(app, register, { out, fail });
  registerStripViewOps(app, register);
}
