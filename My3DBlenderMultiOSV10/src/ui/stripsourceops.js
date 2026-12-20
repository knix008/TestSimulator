// What a strip shows, changed for another file, read again, or taken as the size of the render.
import { followInputs, setEnd } from '../core/stripedit.js';
import { modernize, openSequence } from '../core/stripops.js';
import { contentLength } from '../core/striptime.js';
import { t } from './i18n.js';
import { forgetSounds } from './sound.js';
import { MOVIES, PICTURES, SOUNDS, pickFiles } from './stripuiops.js';

export function registerStripSourceOps(app, register, { out, fail }) {
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id: `sequencer.${id}`, en, ko, icon, undo: false, poll, props, exec });
  const active = () => { const seq = openSequence(app.doc); return seq.strips.find((s) => s.id === seq.active) ?? null; };
  const picked = () => openSequence(app.doc).strips.filter((s) => s.sel);
  const clipOf = (s) => (app.doc.clips ?? []).find((c) => c.id === s.clip) ?? null;
  /** How many frames a strip's source has now, or null when it has no length of its own. */
  const framesOf = (s) => {
    const clip = clipOf(s);
    if (!clip) return null;
    if (clip.kind === 'IMAGES') return clip.frames.length;
    if (s.type === 'SOUND') return clip.seconds ? Math.max(1, Math.round(clip.seconds * (app.doc.fps || 24))) : contentLength(s);
    return clip.length ?? contentLength(s);
  };
  /** The strip counts what its source has now. `adjust`: it gets longer or shorter by as much, and what was cut from its ends stays cut. */
  const recount = (s, adjust) => {
    const total = framesOf(s);
    if (!total || total === s.total) return;
    const was = s.total ?? total;
    modernize(s).total = total;
    if (adjust && !s.retime) setEnd(s, s.start + Math.max(1, s.length + Math.round((total - was) / (s.speed || 1))));
  };

  op('change_path', 'Change File...', '다른 파일로 바꾸기...', 'folder', () => ['IMAGE', 'MOVIE', 'SOUND'].includes(active()?.type), (_, p) => {
    const s = active();
    const clip = clipOf(s);
    const run = s.type === 'IMAGE' || clip?.kind === 'IMAGES';
    const { picture, pictureRun, movieClip, soundClip } = app.stripSources;
    const old = s.type === 'IMAGE' ? app.doc.images.find((i) => i.id === s.image)?.name : clip?.name;
    const take = (made, single) => {
      modernize(s);
      if (s.type === 'IMAGE' && single) s.image = made.id;
      else {
        if (s.type === 'IMAGE') { delete s.image; s.type = 'MOVIE'; s.sound = false; s.speed = 1; s.offset = 0; }
        s.clip = made.id;
        recount(s, run);
      }
      if (s.name === old) s.name = made.name;
      followInputs(openSequence(app.doc));
      app.commit(t('Change File', '파일 바꾸기'));
    };
    if (p.source) {
      const is = (x) => x.id === p.source || x.name === p.source;
      const image = s.type === 'IMAGE' ? app.doc.images.find(is) : null;
      const made = image ?? (app.doc.clips ?? []).find((c) => is(c) && (c.kind === 'SOUND') === (s.type === 'SOUND') && (!run || c.kind === 'IMAGES'));
      if (!made) return 'CANCELLED';
      take(made, Boolean(image));
      return undefined;
    }
    pickFiles(run ? PICTURES : s.type === 'SOUND' ? SOUNDS : MOVIES, run).then(async (files) => {
      if (!files.length) return;
      const made = run ? (files.length > 1 || s.type === 'MOVIE' ? await pictureRun(files, p.use_placeholders) : await picture(files[0])) : s.type === 'SOUND' ? await soundClip(files[0], { mono: Boolean(clip?.mono) }) : await movieClip(files[0]);
      take(made, files.length === 1);
    }).catch(fail('Could not read the file', '파일을 읽을 수 없습니다'));
    return undefined;
  }, [{ name: 'source', type: 'string', def: null, hidden: true }, { name: 'use_placeholders', en: 'Use Placeholders', ko: '빠진 번호는 빈 그림으로', type: 'bool', def: false }]);

  op('reload', 'Reload Strips', '스트립 다시 읽기', 'refresh', () => picked().some((s) => ['IMAGE', 'MOVIE', 'SOUND'].includes(s.type)), (_, p) => {
    const list = picked().filter((s) => ['IMAGE', 'MOVIE', 'SOUND'].includes(s.type));
    forgetSounds(list.map((s) => s.clip).filter(Boolean));
    out.frames.forget();
    for (const s of list) recount(s, p.adjust_length);
    followInputs(openSequence(app.doc));
    for (const e of app.editorsOf('sequencer')) { e.api.clearCache(); e.api.refresh(); }
    app.soundPlayer?.again();
    app.commit(t('Reload Strips', '스트립 다시 읽기'));
  }, [{ name: 'adjust_length', en: 'Adjust Length', ko: '길이 맞추기', type: 'bool', def: false }]);

  const sizeOf = () => { const s = active(); if (!['IMAGE', 'MOVIE'].includes(s?.type)) return null; const clip = clipOf(s); return clip?.width ? [clip.width, clip.height] : out.frames.sizeOf(s) ?? app.editorsOf('sequencer').map((e) => e.api.frames.sizeOf(s)).find(Boolean) ?? null; };
  op('rendersize', 'Set Render Size', '렌더 크기로 쓰기', 'output', () => ['IMAGE', 'MOVIE'].includes(active()?.type), () => {
    const size = sizeOf();
    if (!size) throw new Error('The picture of the strip has not been read yet');
    Object.assign(app.doc.render, { width: Math.round(size[0]), height: Math.round(size[1]) });
    app.commit(t('Set Render Size', '렌더 크기로 쓰기'));
  });
}
